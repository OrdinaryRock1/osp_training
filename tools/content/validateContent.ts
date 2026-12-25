import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { checkAnswerKey, parseAnswerKey } from '../../src/domain/answerKey';
import { parseCatalog } from '../../src/domain/catalog';
import { checkRelativeContentPath } from '../../src/domain/contentPath';
import { parseExplanations } from '../../src/domain/explanations';
import { flattenQuestions, parseTestDefinition } from '../../src/domain/testDefinition';
import { computeContentVersion } from './contentVersion';

export interface Issue {
  level: 'error' | 'warning';
  path: string;
  message: string;
}

export interface ValidationReport {
  issues: Issue[];
  testsChecked: number;
  ok: boolean;
}

export interface ValidateOptions {
  /** Povolí syntetická data (id s prefixem `synthetic-`); pro `dev-fixtures/`, nikdy pro `public/`. */
  allowSynthetic?: boolean;
}

/** Soubory, které smí ležet v adresáři testu. */
const ALLOWED_TOP = new Set(['test.json', 'answer-key.json', 'explanations.json']);
const IMAGE_FILE = /^[a-z0-9][a-z0-9._-]*\.(png|webp)$/i;
/** Cokoli, co nikdy nesmí být servírováno, ani mimo adresáře testů. */
const FORBIDDEN_ANYWHERE = [
  /\.pdf$/i,
  /\.draft\.json$/i,
  /confirmations\.json$/i,
  /(^|[\\/])review([\\/]|$)/i,
  /(^|[\\/])work([\\/]|$)/i,
];

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(full)));
    else files.push(full);
  }
  return files;
}

async function readJson(
  path: string,
): Promise<{ ok: true; value: unknown } | { ok: false; error: string }> {
  try {
    return { ok: true, value: JSON.parse(await readFile(path, 'utf8')) as unknown };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

function hasImageMagic(bytes: Buffer): boolean {
  const png =
    bytes.length > 8 &&
    bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const webp =
    bytes.length > 12 &&
    bytes.subarray(0, 4).toString('latin1') === 'RIFF' &&
    bytes.subarray(8, 12).toString('latin1') === 'WEBP';
  return png || webp;
}

/**
 * Validuje obsah statické aplikace (`<publicDir>/tests`) stejnými schématy jako aplikace
 * a hlídá, aby se do servírovaných souborů nedostalo nic, co tam nepatří.
 */
export async function validateContent(
  publicDir: string,
  options: ValidateOptions = {},
): Promise<ValidationReport> {
  const issues: Issue[] = [];
  const error = (path: string, message: string) => issues.push({ level: 'error', path, message });
  const warn = (path: string, message: string) => issues.push({ level: 'warning', path, message });
  const rel = (p: string) => relative(publicDir, p).split(sep).join('/');

  const testsDir = join(publicDir, 'tests');
  const catalogPath = join(testsDir, 'catalog.json');
  if (!(await exists(catalogPath))) {
    error('tests/catalog.json', 'Chybí katalog testů.');
    return { issues, testsChecked: 0, ok: false };
  }

  // 1) Zakázané soubory kdekoli v servírovaném adresáři.
  const allFiles = await walk(publicDir);
  for (const file of allFiles) {
    const r = rel(file);
    if (FORBIDDEN_ANYWHERE.some((re) => re.test(r))) {
      error(
        r,
        'Zakázaný soubor v servírovaném adresáři (PDF, draft, potvrzení nebo kontrolní sestava).',
      );
    }
    if (!options.allowSynthetic && /synthetic/i.test(r)) {
      error(r, 'Syntetická vývojová data nesmí být v produkčním adresáři.');
    }
  }

  // 2) Katalog.
  const rawCatalog = await readJson(catalogPath);
  if (!rawCatalog.ok) {
    error('tests/catalog.json', `Neplatný JSON: ${rawCatalog.error}`);
    return { issues, testsChecked: 0, ok: false };
  }
  const catalog = parseCatalog(rawCatalog.value);
  if (!catalog.ok) {
    for (const message of catalog.errors) error('tests/catalog.json', message);
    return { issues, testsChecked: 0, ok: false };
  }
  const catalogIds = new Set(catalog.data.tests.map((t) => t.id));

  // 3) Allowlist souborů v adresářích testů a osiřelé adresáře.
  for (const file of allFiles) {
    const parts = rel(file).split('/');
    if (parts[0] !== 'tests' || parts.length < 2) continue;
    if (parts.length === 2) {
      if (parts[1] !== 'catalog.json') error(rel(file), 'Neočekávaný soubor v adresáři tests/.');
      continue;
    }
    const [, id, ...rest] = parts as [string, string, ...string[]];
    if (!catalogIds.has(id)) {
      error(rel(file), `Soubor patří k testu „${id}“, který není v katalogu.`);
      continue;
    }
    const allowed =
      (rest.length === 1 && ALLOWED_TOP.has(rest[0]!)) ||
      (rest.length === 2 && rest[0] === 'questions' && IMAGE_FILE.test(rest[1]!));
    if (!allowed) error(rel(file), 'Soubor není na seznamu povolených souborů testu.');
  }

  // 4) Jednotlivé testy.
  for (const entry of catalog.data.tests) {
    const dir = join(testsDir, entry.id);
    const at = (name: string) => `tests/${entry.id}/${name}`;

    if (!options.allowSynthetic && entry.id.startsWith('synthetic-')) {
      error(`tests/catalog.json`, `Syntetický test „${entry.id}“ nesmí být v produkčním katalogu.`);
    }

    const rawTest = await readJson(join(dir, 'test.json'));
    if (!rawTest.ok) {
      error(at('test.json'), `Nelze načíst: ${rawTest.error}`);
      continue;
    }
    const parsed = parseTestDefinition(rawTest.value);
    if (!parsed.ok) {
      for (const message of parsed.errors) error(at('test.json'), message);
      continue;
    }
    const test = parsed.data;
    if (test.id !== entry.id)
      error(at('test.json'), `Id „${test.id}“ neodpovídá id v katalogu „${entry.id}“.`);

    const imageBytes: Buffer[] = [];
    let imagesComplete = true;
    for (const { question } of flattenQuestions(test)) {
      const check = checkRelativeContentPath(question.image);
      if (!check.ok) {
        imagesComplete = false; // už nahlášeno schématem
        continue;
      }
      const file = join(dir, ...check.normalized.split('/'));
      if (!(await exists(file))) {
        error(at(check.normalized), `Chybí obrázek otázky ${question.id}.`);
        imagesComplete = false;
        continue;
      }
      const bytes = await readFile(file);
      if (!hasImageMagic(bytes)) {
        error(at(check.normalized), `Soubor u otázky ${question.id} není platný PNG ani WebP.`);
      }
      imageBytes.push(bytes);
    }
    // Verze obsahu se vynucuje: klíč je vázán na ni, takže upravený obsah nesmí zdědit platný klíč.
    if (imagesComplete) {
      const expected = computeContentVersion(test, imageBytes);
      if (test.contentVersion !== expected) {
        error(
          at('test.json'),
          `contentVersion („${test.contentVersion}“) neodpovídá obsahu testu (očekáváno „${expected}“). Obsah se změnil bez nové verze, nebo byla verze upravena ručně.`,
        );
      }
    }

    // Klíč.
    const keyPath = join(dir, 'answer-key.json');
    const keyOnDisk = await exists(keyPath);
    if (keyOnDisk && !test.answerKey) {
      error(at('answer-key.json'), 'Soubor klíče existuje, ale test.json na něj neodkazuje.');
    }
    if (test.answerKey) {
      if (!keyOnDisk) {
        error(at('answer-key.json'), 'test.json odkazuje na klíč, ale soubor chybí.');
      } else {
        const rawKey = await readJson(keyPath);
        if (!rawKey.ok) {
          // Hláška parseru cituje kus souboru, tedy i odpovědi.
          error(at('answer-key.json'), 'Soubor klíče nelze načíst nebo není platný JSON.');
        } else {
          const key = parseAnswerKey(rawKey.value);
          if (!key.ok) {
            for (const message of key.errors) error(at('answer-key.json'), message);
          } else {
            if (key.data.status !== test.answerKey.status) {
              error(
                at('answer-key.json'),
                `Stav klíče („${key.data.status}“) se liší od stavu v test.json („${test.answerKey.status}“).`,
              );
            }
            const check = checkAnswerKey(test, key.data);
            if (test.answerKey.status === 'verified' && !check.usable) {
              for (const reason of check.reasons) error(at('answer-key.json'), reason);
            } else if (!check.usable) {
              warn(
                at('answer-key.json'),
                `Neověřený klíč zatím nelze použít: ${check.reasons.join(' ')}`,
              );
            }
          }
        }
      }
    }

    // Vysvětlení.
    const expPath = join(dir, 'explanations.json');
    const expOnDisk = await exists(expPath);
    if (expOnDisk && !test.explanations) {
      error(
        at('explanations.json'),
        'Soubor vysvětlení existuje, ale test.json na něj neodkazuje.',
      );
    }
    if (test.explanations) {
      if (!expOnDisk) {
        error(at('explanations.json'), 'test.json odkazuje na vysvětlení, ale soubor chybí.');
      } else {
        const rawExp = await readJson(expPath);
        if (!rawExp.ok) {
          error(at('explanations.json'), `Neplatný JSON: ${rawExp.error}`);
        } else {
          const exp = parseExplanations(rawExp.value);
          if (!exp.ok) {
            for (const message of exp.errors) error(at('explanations.json'), message);
          } else {
            if (exp.data.testId !== test.id)
              error(at('explanations.json'), 'Vysvětlení patří k jinému testu.');
            if (exp.data.testContentVersion !== test.contentVersion) {
              error(at('explanations.json'), 'Vysvětlení patří k jiné verzi obsahu testu.');
            }
            const known = new Set(flattenQuestions(test).map((q) => q.question.id));
            for (const id of Object.keys(exp.data.items)) {
              if (!known.has(id))
                error(at('explanations.json'), `Vysvětlení pro neznámou otázku ${id}.`);
            }
          }
        }
      }
    }
  }

  return {
    issues,
    testsChecked: catalog.data.tests.length,
    ok: !issues.some((i) => i.level === 'error'),
  };
}
