import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import {
  buildVerifiedKey,
  parseContentConfirmations,
  parseDraft,
  parseKeyConfirmations,
  unconfirmedContent,
} from '../../src/domain/answerKey';
import {
  flattenQuestions,
  parseTestDefinition,
  type TestDefinition,
} from '../../src/domain/testDefinition';
import { computeContentVersion, sha256 } from '../content/contentVersion';
import { generateCatalog } from '../content/generateCatalog';
import { validateContent } from '../content/validateContent';
import { cleanDocumentSchema, metaSchema } from './ir';
import { readJsonFile } from './pipeline';
import { checkVerifyGate } from './scio/verify/gate';
import { workPaths } from './workdir';

export class PublishError extends Error {
  readonly errors: string[];
  constructor(errors: string[]) {
    super(errors.join('\n'));
    this.name = 'PublishError';
    this.errors = errors;
  }
}

export interface PublishOptions {
  workRoot: string;
  publicDir: string;
  testId: string;
  /** Povolí syntetická data (id `synthetic-…`); jen pro vývoj, nikdy pro produkční `public/`. */
  allowSynthetic?: boolean;
  /** Nahradí už publikovaný obsah testu; při chybě zůstane původní verze. */
  replace?: boolean;
  now?: Date;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const sha = sha256;

async function exists(path: string) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** Serializace do `test.json`: prázdné nepovinné odkazy se vynechávají. */
export function serializeTest(test: TestDefinition) {
  const { answerKey, explanations, scoring, ...rest } = test;
  return {
    ...rest,
    ...(answerKey ? { answerKey } : {}),
    ...(explanations ? { explanations } : {}),
    ...(scoring ? { scoring } : {}),
  };
}

async function readParsed<T>(
  path: string,
  parse: (raw: unknown) => { ok: true; data: T } | { ok: false; errors: string[] },
  label: string,
  errors: string[],
): Promise<T | null> {
  if (!(await exists(path))) {
    errors.push(`${label}: soubor chybí (${path}).`);
    return null;
  }
  let raw: unknown;
  try {
    raw = await readJsonFile(path);
  } catch {
    // Hláška JSON.parse cituje kus souboru, u klíče by tím vypsala odpovědi.
    errors.push(`${label}: neplatný JSON.`);
    return null;
  }
  const result = parse(raw);
  if (!result.ok) {
    errors.push(...result.errors.map((e) => `${label}: ${e}`));
    return null;
  }
  return result.data;
}

const readMeta = (path: string, errors: string[]) =>
  readParsed(
    path,
    (raw) => {
      const r = metaSchema.safeParse(raw);
      return r.success
        ? { ok: true as const, data: r.data }
        : {
            ok: false as const,
            errors: r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
          };
    },
    'meta.json',
    errors,
  );

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Soubory v adresáři (relativní cesty), `test.json` poslední: odkazuje na ostatní. */
async function filesIn(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)))
    .sort((a, b) => Number(a === 'test.json') - Number(b === 'test.json') || (a < b ? -1 : 1));
}

/**
 * Přenese obsah `from` do `to` po souborech a smaže, co v `from` není. Adresáře se nepřejmenovávají:
 * běžící `vite` sleduje podadresáře `public/` a Windows pak přejmenování nadřazené složky odmítne
 * (EPERM). Zápis souboru, který zrovna někdo čte, se krátce opakuje.
 */
async function syncDir(from: string, to: string): Promise<void> {
  const files = await filesIn(from);
  for (const file of files) {
    await mkdir(dirname(join(to, file)), { recursive: true });
    for (let attempt = 1; ; attempt++) {
      try {
        await copyFile(join(from, file), join(to, file));
        break;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code ?? '';
        if (attempt >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(code)) throw error;
        await new Promise((r) => setTimeout(r, 100 * attempt));
      }
    }
  }
  const keep = new Set(files);
  for (const file of await filesIn(to))
    if (!keep.has(file)) await rm(join(to, file), { force: true });
}

/** Značka vedle zálohy: záloha je celá. Vzniká po ní a mizí před ní. */
const backupMarker = (backup: string) => `${backup}.complete`;

async function dropBackup(backup: string): Promise<void> {
  await rm(backupMarker(backup), { force: true });
  await rm(backup, { recursive: true, force: true });
}

async function restoreBackup(targetDir: string, backup: string): Promise<void> {
  await syncDir(backup, targetDir);
  await dropBackup(backup);
}

/** Přerušená výměna: celá záloha se vrátí; bez značky se cíl ještě neměnil a záloha se zahodí. */
async function recoverInterrupted(targetDir: string, backup: string): Promise<void> {
  if (await exists(backupMarker(backup))) await restoreBackup(targetDir, backup);
  else await dropBackup(backup);
}

/**
 * Publikace OBSAHU testu do `public/tests/<id>/`. Vyžaduje potvrzení všech otázek v kontrole
 * obsahu. Klíč se nepublikuje (to dělá `publishKey`), takže `test.json` ho neobsahuje.
 * Nová verze se nejdřív celá připraví a ověří mimo `public/`; při chybě zůstane původní stav.
 */
export async function publishContent(options: PublishOptions): Promise<TestDefinition> {
  const { workRoot, publicDir, testId } = options;
  const paths = workPaths(workRoot, testId);
  const errors: string[] = [];

  const ir = await readParsed(
    paths.ir,
    (raw) => {
      const r = cleanDocumentSchema.safeParse(raw);
      return r.success
        ? { ok: true as const, data: r.data }
        : { ok: false as const, errors: r.error.issues.map((i) => i.message) };
    },
    'ir.json',
    errors,
  );
  const meta = await readMeta(paths.meta, errors);
  const confirmations = await readParsed(
    paths.contentConfirmations,
    parseContentConfirmations,
    'content-confirmations.json',
    errors,
  );
  if (!ir || !meta || !confirmations) throw new PublishError(errors);

  if (ir.testId !== testId) errors.push(`ir.json patří k jinému testu („${ir.testId}“).`);
  if (confirmations.testId !== testId) errors.push('Potvrzení obsahu patří k jinému testu.');
  const missing = unconfirmedContent(
    ir.questions.map((q) => q.id),
    confirmations,
  );
  if (missing.length)
    errors.push(`Obsah není potvrzen u ${missing.length} otázek: ${missing.join(', ')}.`);
  errors.push(...(await checkVerifyGate(paths, { synthetic: testId.startsWith('synthetic-') })));
  const sectionIds = new Set(ir.sections.map((s) => s.id));
  for (const id of Object.keys(meta.timeLimits)) {
    if (!sectionIds.has(id)) errors.push(`meta.json: časový limit pro neznámý oddíl „${id}“.`);
  }

  const imageBytes = new Map<string, Buffer>();
  for (const question of ir.questions) {
    const file = join(paths.questionsDir, `${question.id}.png`);
    if (!(await exists(file))) {
      errors.push(`Chybí obrázek otázky ${question.id} (${file}).`);
      continue;
    }
    const bytes = await readFile(file);
    if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE))
      errors.push(`Obrázek otázky ${question.id} není PNG.`);
    imageBytes.set(question.id, bytes);
  }
  if (errors.length) throw new PublishError(errors);

  const test: TestDefinition = {
    schemaVersion: 1,
    id: testId,
    contentVersion: 'pending',
    title: meta.title,
    metadata: {
      source: meta.source,
      verified: meta.verified,
      date: meta.date,
      dateLabel: meta.dateLabel,
      variant: meta.variant,
    },
    sections: [...ir.sections]
      .sort((a, b) => a.order - b.order)
      .map((section) => ({
        id: section.id,
        title: section.title,
        order: section.order,
        timeLimitSeconds: meta.timeLimits[section.id] ?? null,
        questions: ir.questions
          .filter((q) => q.sectionId === section.id)
          .sort((a, b) => a.order - b.order)
          .map((q) => ({
            id: q.id,
            order: q.order,
            image: `questions/${q.id}.png`,
            options: q.options.map((o) => o.label),
            ...(q.groups ? { optionGroups: q.groups } : {}),
            topicId: null,
          })),
      })),
    answerKey: null,
    explanations: null,
    scoring: meta.scoring,
  };

  // Verze se počítá ze zparsovaného objektu (kanonické pořadí), proto nejdřív validace.
  const parsed = parseTestDefinition(JSON.parse(JSON.stringify(serializeTest(test))));
  if (!parsed.ok) throw new PublishError(parsed.errors.map((e) => `test.json: ${e}`));
  parsed.data.contentVersion = computeContentVersion(
    parsed.data,
    flattenQuestions(parsed.data).map((q) => imageBytes.get(q.question.id)!),
  );

  const targetDir = join(publicDir, 'tests', testId);
  const staging = join(workRoot, '.publish', testId);
  const backup = join(workRoot, '.publish', `${testId}.old`);
  await recoverInterrupted(targetDir, backup);
  const replacing = await exists(targetDir);
  if (replacing) {
    if (!options.replace)
      throw new PublishError([
        `Test „${testId}“ už je publikován (${targetDir}). Pro výměnu za novou verzi použijte --replace.`,
      ]);
    // Klíč a vysvětlení jsou vázané na verzi obsahu; výměna je nesmí tiše zahodit.
    const bound: string[] = [];
    for (const f of ['answer-key.json', 'explanations.json'])
      if (await exists(join(targetDir, f))) bound.push(f);
    if (bound.length)
      throw new PublishError([
        `Publikovaný test „${testId}“ obsahuje ${bound.join(' a ')}; výměna obsahu by je zneplatnila. Nejdřív je ručně odstraňte.`,
      ]);
  }

  const assertValid = async (dir: string) => {
    const report = await validateContent(dir, { allowSynthetic: options.allowSynthetic });
    if (!report.ok)
      throw new PublishError(
        report.issues.filter((i) => i.level === 'error').map((i) => `${i.path}: ${i.message}`),
      );
  };

  // 1) Celá nová verze se připraví a ověří stranou; `public/` se zatím nemění.
  const stagedDir = join(staging, 'tests', testId);
  await rm(staging, { recursive: true, force: true });
  try {
    await mkdir(join(stagedDir, 'questions'), { recursive: true });
    for (const [id, bytes] of imageBytes)
      await writeFile(join(stagedDir, 'questions', `${id}.png`), bytes);
    await writeFile(
      join(stagedDir, 'test.json'),
      `${JSON.stringify(serializeTest(parsed.data), null, 2)}\n`,
      'utf8',
    );
    await generateCatalog(staging);
    await assertValid(staging);

    // 2) Zápis po souborech; při jakékoli chybě se vrátí původní verze.
    if (replacing) {
      await rm(backup, { recursive: true, force: true });
      await syncDir(targetDir, backup);
      await writeFile(backupMarker(backup), '', 'utf8');
    }
    try {
      await syncDir(stagedDir, targetDir);
      await generateCatalog(publicDir);
      await assertValid(publicDir);
    } catch (error) {
      try {
        if (replacing) await restoreBackup(targetDir, backup);
        else await rm(targetDir, { recursive: true, force: true });
        await generateCatalog(publicDir);
      } catch (restoreError) {
        throw new PublishError([
          `Publikace selhala: ${reasonOf(error)}`,
          replacing
            ? `Původní verzi se nepodařilo vrátit (${reasonOf(restoreError)}). Celá je v ${backup}; další spuštění publish-content ji vrátí.`
            : `Neúplný test se nepodařilo odstranit (${reasonOf(restoreError)}): ${targetDir}.`,
        ]);
      }
      throw error;
    }
    if (replacing) await dropBackup(backup);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  return parsed.data;
}

/**
 * Publikace OVĚŘENÉHO KLÍČE. Samostatný krok: lze jej spustit i dlouho po publikaci obsahu
 * (např. až po absolvování testu). Vyžaduje potvrzení každé otázky; kandidáty z draftu
 * nikdy nepřebírá automaticky.
 */
export async function publishKey(options: PublishOptions): Promise<void> {
  const { workRoot, publicDir, testId } = options;
  const paths = workPaths(workRoot, testId);
  const errors: string[] = [];

  const testPath = join(publicDir, 'tests', testId, 'test.json');
  const test = await readParsed(testPath, parseTestDefinition, 'test.json', errors);
  const draft = await readParsed(paths.draft, parseDraft, 'answer-key.draft.json', errors);
  const confirmations = await readParsed(
    paths.keyConfirmations,
    parseKeyConfirmations,
    'key-confirmations.json',
    errors,
  );
  if (!test || !draft || !confirmations) throw new PublishError(errors);
  if (test.answerKey) {
    throw new PublishError([
      `Test „${testId}“ už má publikovaný klíč; pro změnu jej nejdřív ručně odstraňte.`,
    ]);
  }

  const answersPreview = JSON.stringify(
    confirmations.items.map((i) => [i.questionId, ...(i.groupId ? [i.groupId] : []), i.answer]),
  );
  const built = buildVerifiedKey({
    test,
    draft,
    confirmations,
    keyVersion: sha(answersPreview).slice(0, 12),
    now: options.now ?? new Date(),
  });
  if (!built.ok) throw new PublishError(built.errors);

  const keyPath = join(publicDir, 'tests', testId, 'answer-key.json');
  const testBackup = await readFile(testPath, 'utf8');
  try {
    await writeFile(keyPath, `${JSON.stringify(built.key, null, 2)}\n`, 'utf8');
    const updated = {
      ...serializeTest(test),
      answerKey: { file: 'answer-key.json', status: 'verified' },
    };
    await writeFile(testPath, `${JSON.stringify(updated, null, 2)}\n`, 'utf8');
    const report = await validateContent(publicDir, { allowSynthetic: options.allowSynthetic });
    if (!report.ok) {
      throw new PublishError(
        report.issues.filter((i) => i.level === 'error').map((i) => `${i.path}: ${i.message}`),
      );
    }
  } catch (error) {
    await rm(keyPath, { force: true });
    await writeFile(testPath, testBackup, 'utf8');
    throw error;
  }
}

/**
 * Zapíše do publikovaného `test.json` bodování z `meta.json`. Obsah, obrázky, klíč ani
 * `contentVersion` se nemění, takže jde použít i u testu s publikovaným klíčem.
 */
export async function publishScoring(options: PublishOptions): Promise<TestDefinition> {
  const { workRoot, publicDir, testId } = options;
  const errors: string[] = [];
  const testPath = join(publicDir, 'tests', testId, 'test.json');
  const test = await readParsed(testPath, parseTestDefinition, 'test.json', errors);
  const meta = await readMeta(workPaths(workRoot, testId).meta, errors);
  if (!test || !meta) throw new PublishError(errors);
  if (!meta.scoring) throw new PublishError(['meta.json neobsahuje bodování.']);
  const old = test.scoring;
  if (old?.version === meta.scoring.version && JSON.stringify(old) !== JSON.stringify(meta.scoring))
    throw new PublishError(['Bodování se změnilo, ale jeho verze (`version`) zůstala stejná.']);

  const updated = { ...test, scoring: meta.scoring };
  const backup = await readFile(testPath, 'utf8');
  try {
    await writeFile(testPath, `${JSON.stringify(serializeTest(updated), null, 2)}\n`, 'utf8');
    const report = await validateContent(publicDir, { allowSynthetic: options.allowSynthetic });
    if (!report.ok)
      throw new PublishError(
        report.issues.filter((i) => i.level === 'error').map((i) => `${i.path}: ${i.message}`),
      );
  } catch (error) {
    await writeFile(testPath, backup, 'utf8');
    throw error;
  }
  return updated;
}

/**
 * Zapíše do publikovaného `test.json` typy úloh (`topicId`) podle čísel otázek. Nic jiného se
 * nemění: obsah, obrázky, klíč ani `contentVersion`. `null` = otázka zůstane bez typu.
 */
export async function publishTypes(
  options: PublishOptions,
  types: ReadonlyMap<number, string | null>,
): Promise<TestDefinition> {
  const { publicDir, testId } = options;
  const errors: string[] = [];
  const testPath = join(publicDir, 'tests', testId, 'test.json');
  const test = await readParsed(testPath, parseTestDefinition, 'test.json', errors);
  if (!test) throw new PublishError(errors);

  const orders = flattenQuestions(test).map((q) => q.question.order);
  if (orders.length !== types.size || !orders.every((n) => types.has(n)))
    throw new PublishError(['Čísla otázek v testu a ve zdrojovém PDF si neodpovídají.']);

  // Upravuje se surový JSON, aby se kromě `topicId` nezměnil ani tvar souboru.
  const backup = await readFile(testPath, 'utf8');
  const raw = JSON.parse(backup) as {
    sections: Array<{ questions: Array<{ order: number; topicId?: string | null }> }>;
  };
  for (const section of raw.sections)
    for (const question of section.questions) question.topicId = types.get(question.order) ?? null;
  try {
    await writeFile(testPath, `${JSON.stringify(raw, null, 2)}\n`, 'utf8');
    const report = await validateContent(publicDir, { allowSynthetic: options.allowSynthetic });
    if (!report.ok)
      throw new PublishError(
        report.issues.filter((i) => i.level === 'error').map((i) => `${i.path}: ${i.message}`),
      );
  } catch (error) {
    await writeFile(testPath, backup, 'utf8');
    throw error;
  }
  const updated = parseTestDefinition(raw);
  return updated.ok ? updated.data : test;
}
