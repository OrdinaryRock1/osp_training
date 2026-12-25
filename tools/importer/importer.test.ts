// @vitest-environment node
import { existsSync, watch } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkAnswerKey, parseAnswerKey } from '../../src/domain/answerKey';
import { isValid } from '../../src/domain/catalogItem';
import { parseTestDefinition } from '../../src/domain/testDefinition';
import { loadCatalog, type FetchFn } from '../../src/data/catalog/loadCatalog';
import { validateContent } from '../content/validateContent';
import { PNG_BYTES } from '../content/fsFixture';
import { cleanDocumentSchema } from './ir';
import { extractPdf } from './extract';
import {
  stageContentReport,
  stageExtract,
  stageKeyReport,
  reconstructionSummary,
  stageReconstruct,
  stageRender,
} from './pipeline';
import { PublishError, publishContent, publishKey, publishScoring } from './publish';
import { reconstructSimple } from './reconstructSimple';
import { makeScoring } from '../../src/test/fixtures';
import { noteSkip } from './skipNotice';
import { questionHtml, type Renderer } from './render';
import { contentReviewHtml, keyReviewHtml } from './reports';
import {
  buildSyntheticPdf,
  syntheticDemoSections,
  type SyntheticSection,
} from './synthetic/makeSyntheticPdf';
import { workPaths } from './workdir';

const ID = 'synthetic-demo';
let root: string;
let workRoot: string;
let publicDir: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'scio-importer-'));
  workRoot = join(root, 'work');
  publicDir = join(root, 'public');
  await mkdir(join(publicDir, 'tests'), { recursive: true });
  await writeFile(join(publicDir, 'tests', 'catalog.json'), '{"schemaVersion":1,"tests":[]}');
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** Náhrada prohlížeče: zapíše platný PNG. Obsah neříká nic o klíči. */
const stubRenderer: Renderer = {
  async render(doc, outDir) {
    await mkdir(outDir, { recursive: true });
    for (const q of doc.questions) await writeFile(join(outDir, `${q.id}.png`), PNG_BYTES);
    return doc.questions.map((q) => `${q.id}.png`);
  },
};

async function prepare(sections: SyntheticSection[] = syntheticDemoSections()) {
  const paths = workPaths(workRoot, ID);
  await mkdir(paths.dir, { recursive: true });
  await writeFile(paths.pdf, buildSyntheticPdf(sections));
  await writeFile(
    paths.meta,
    JSON.stringify({
      schemaVersion: 1,
      title: 'SYNTETICKÝ TEST',
      source: 'syntetická data',
      verified: false,
    }),
  );
  return paths;
}

async function runToReports(sections?: SyntheticSection[]) {
  const paths = await prepare(sections);
  await stageExtract(paths);
  const reconstruction = await stageReconstruct(paths, ID);
  await stageRender(paths, stubRenderer);
  await stageContentReport(paths);
  await stageKeyReport(paths);
  return { paths, reconstruction };
}

const readJson = async (path: string) => JSON.parse(await readFile(path, 'utf8'));

describe('extrakce syntetického PDF', () => {
  it('rozpozná tučné písmo jen u tučně vysázených možností a zaznamená signál', async () => {
    const pdf = buildSyntheticPdf(syntheticDemoSections());
    const extraction = await extractPdf(new Uint8Array(pdf), 'synthetic.pdf');
    const items = extraction.pages.flatMap((p) => p.items);
    const bold = items.filter((i) => i.boldSignals.length > 0).map((i) => i.text);
    expect(bold).toEqual([
      'A) fake option alpha 1',
      'C) fake option gamma 2',
      'B) fake option beta 1',
    ]);
    expect(items.find((i) => i.text.startsWith('A) fake option alpha 1'))?.boldSignals).toEqual([
      'font-name',
    ]);
    expect(items.some((i) => i.fontName === 'Helvetica')).toBe(true);
    expect(extraction.source.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('rekonstrukce', () => {
  it('vytvoří čistou reprezentaci a kandidáty klíče', async () => {
    const { reconstruction } = await runToReports();
    const { document, draft } = reconstruction;
    expect(document.questions.map((q) => q.id)).toEqual([
      'section-1-q1',
      'section-1-q2',
      'section-2-q1',
    ]);
    expect(document.sections.map((s) => s.title)).toEqual([
      'SYNTHETIC SECTION ONE',
      'SYNTHETIC SECTION TWO',
    ]);
    expect(draft.candidates.map((c) => [c.questionId, c.state, c.candidate])).toEqual([
      ['section-1-q1', 'candidate', 'A'],
      ['section-1-q2', 'candidate', 'C'],
      ['section-2-q1', 'candidate', 'B'],
    ]);
    expect(draft.candidates[0]?.signals).toEqual(['font-name']);
    // Čistá reprezentace odpovídá textu, ale nezná tučnost.
    expect(document.questions[0]?.options[0]?.text).toBe('fake option alpha 1');
  });

  const variants: Array<[string, SyntheticSection[], string]> = [
    [
      'žádná tučná možnost',
      [
        {
          title: 'S',
          questions: [
            {
              stem: ['Q'],
              options: [
                { label: 'A', text: 'a' },
                { label: 'B', text: 'b' },
              ],
              bold: [],
            },
          ],
        },
      ],
      'Žádná možnost není tučně',
    ],
    [
      'více tučných možností',
      [
        {
          title: 'S',
          questions: [
            {
              stem: ['Q'],
              options: [
                { label: 'A', text: 'a' },
                { label: 'B', text: 'b' },
              ],
              bold: ['A', 'B'],
            },
          ],
        },
      ],
      'Více tučných možností: A, B',
    ],
  ];
  it.each(variants)(
    '%s → „uncertain“ bez kandidáta (nikdy se nerozhoduje automaticky)',
    async (_name, sections, note) => {
      const { reconstruction } = await runToReports(sections);
      const c = reconstruction.draft.candidates[0]!;
      expect(c.state).toBe('uncertain');
      expect(c.candidate).toBeNull();
      expect(c.note).toContain(note);
      // Důvod nejistoty je jen v draftu; varování (viditelná při kontrole obsahu) o klíči mlčí.
      expect(reconstruction.warnings).toEqual([]);
    },
  );

  it('řádky mimo otázku se nehlásí tiše, ale jako varování', async () => {
    const paths = await prepare();
    await stageExtract(paths);
    const extraction = await readJson(paths.extraction);
    extraction.pages[0].items.unshift({
      text: 'STRAY LINE',
      x: 56,
      y: 840,
      fontName: 'Helvetica',
      boldSignals: [],
    });
    const r = reconstructSimple(extraction, ID);
    expect(r.warnings.some((w) => w.message.includes('STRAY LINE'))).toBe(true);
  });
});

describe('oddělení klíče od čisté reprezentace (ochrana proti úniku)', () => {
  it('IR odmítne jakékoli pole o tučnosti nebo odpovědi', () => {
    const base = {
      schemaVersion: 1,
      testId: ID,
      sections: [{ id: 's', title: 'S', order: 1 }],
      questions: [
        {
          id: 'q',
          sectionId: 's',
          order: 1,
          stem: ['x'],
          options: [
            { label: 'A', text: 'a' },
            { label: 'B', text: 'b' },
          ],
        },
      ],
    };
    expect(cleanDocumentSchema.safeParse(base).success).toBe(true);
    const withBold = structuredClone(base) as any;
    withBold.questions[0].options[0].bold = true;
    expect(cleanDocumentSchema.safeParse(withBold).success).toBe(false);
    const withAnswer = structuredClone(base) as any;
    withAnswer.questions[0].correct = 'A';
    expect(cleanDocumentSchema.safeParse(withAnswer).success).toBe(false);
  });

  it('PDF lišící se jen tučnými možnostmi dá shodné IR a shodné obrázky (HTML)', async () => {
    const make = (bold: Array<'A' | 'B' | 'C'>): SyntheticSection[] => [
      {
        title: 'S',
        questions: [
          {
            stem: ['Q one'],
            options: [
              { label: 'A', text: 'x' },
              { label: 'B', text: 'y' },
              { label: 'C', text: 'z' },
            ],
            bold,
          },
        ],
      },
    ];
    const run = async (bold: Array<'A' | 'B' | 'C'>) => {
      const extraction = await extractPdf(new Uint8Array(buildSyntheticPdf(make(bold))), 's.pdf');
      return reconstructSimple(extraction, ID);
    };
    const a = await run(['A']);
    const c = await run(['C']);
    expect(a.document).toEqual(c.document);
    expect(a.draft.candidates[0]?.candidate).toBe('A');
    expect(c.draft.candidates[0]?.candidate).toBe('C');
    expect(questionHtml(a.document.questions[0]!)).toBe(questionHtml(c.document.questions[0]!));
  });

  it('HTML otázky nemá žádné prvky ani styly pro zvýraznění a všechny možnosti jsou stejně', async () => {
    const { reconstruction } = await runToReports();
    for (const q of reconstruction.document.questions) {
      const html = questionHtml(q);
      expect(html).not.toMatch(/<(b|strong|em|mark|u|i)[\s>]/i);
      const weights = [...html.matchAll(/font-weight:\s*([^;}\s]+)/gi)].map((m) => m[1]);
      expect(weights.length).toBeGreaterThan(0);
      expect(new Set(weights)).toEqual(new Set(['400']));
      const classes = [...html.matchAll(/<li class="([^"]+)"/g)].map((m) => m[1]);
      expect(new Set(classes).size).toBe(1);
      expect(html).not.toMatch(/candidate|bold|correct|answer/i);
    }
  });

  it('názvy souborů obrázků nenesou informaci o odpovědi', async () => {
    const { paths } = await runToReports();
    const files = await readdir(paths.questionsDir);
    expect(files.sort()).toEqual(['section-1-q1.png', 'section-1-q2.png', 'section-2-q1.png']);
  });

  it('warnings.json ani výpis rekonstrukce neobsahují nic o klíči (ani u nejistých otázek)', async () => {
    const sections: SyntheticSection[] = [
      {
        title: 'S',
        questions: [
          {
            stem: ['Q one'],
            options: [
              { label: 'A', text: 'x' },
              { label: 'B', text: 'y' },
              { label: 'C', text: 'z' },
            ],
            bold: ['A', 'B'], // více tučných → nejisté
          },
          {
            stem: ['Q two'],
            options: [
              { label: 'A', text: 'x' },
              { label: 'B', text: 'y' },
            ],
            bold: [], // žádná tučná → nejisté
          },
        ],
      },
    ];
    const paths = await prepare(sections);
    await stageExtract(paths);
    const result = await stageReconstruct(paths, ID);
    expect(result.draft.candidates.filter((c) => c.state === 'uncertain')).toHaveLength(2);
    const onDisk = await readFile(paths.warnings, 'utf8');
    const printed = reconstructionSummary(result).join('\n');
    for (const text of [onDisk, printed]) {
      expect(text).not.toMatch(/tučn|bold|kandidát(?!i klíče)|font-name|font-flag|\\bA, B\\b/i);
    }
    expect(printed).toMatch(/nejistých: 2/);
  });

  it('sestava obsahu otevřeně říká, co kontrola obsahu neověřuje', () => {
    const html = contentReviewHtml(
      cleanDocumentSchema.parse({
        schemaVersion: 1,
        testId: ID,
        sections: [{ id: 's', title: 'S', order: 1 }],
        questions: [
          {
            id: 'q',
            sectionId: 's',
            order: 1,
            stem: ['x'],
            options: [
              { label: 'A', text: 'a' },
              { label: 'B', text: 'b' },
            ],
          },
        ],
      }),
    );
    expect(html).toMatch(/NEověřuje/);
    expect(html).toMatch(/prozradí klíč/);
  });

  it('sestava obsahu neprozrazuje klíč, sestava klíče ano a je tak označená', async () => {
    const { reconstruction } = await runToReports();
    const content = contentReviewHtml(reconstruction.document);
    const key = keyReviewHtml(reconstruction.document, reconstruction.draft);
    // Banner sestavy obecně zmiňuje tučné písmo zdroje; konkrétní data o klíči v ní být nesmí.
    expect(content).not.toMatch(/kandidát|font-name|font-flag|candidate|boldOptions/i);
    expect(content).toContain('fake option alpha 1');
    expect(key).toContain('font-name');
    expect(key).toMatch(/prozrazuje správné odpovědi/);
  });

  it('šablony potvrzení neprojdou schématem, dokud je uživatel nevyplní', async () => {
    const { paths } = await runToReports();
    const { parseContentConfirmations, parseKeyConfirmations } =
      await import('../../src/domain/answerKey');
    const content = await readJson(join(paths.reviewDir, 'content-confirmations.template.json'));
    const key = await readJson(join(paths.reviewDir, 'key-confirmations.template.json'));
    expect(parseContentConfirmations(content).ok).toBe(false);
    expect(parseKeyConfirmations(key).ok).toBe(false);
  });
});

describe('publikace', () => {
  async function confirmContent(paths: ReturnType<typeof workPaths>, ids: string[]) {
    await writeFile(
      paths.contentConfirmations,
      JSON.stringify({
        schemaVersion: 1,
        testId: ID,
        items: ids.map((id) => ({ questionId: id, decision: 'confirmed' })),
      }),
    );
  }
  const ALL = ['section-1-q1', 'section-1-q2', 'section-2-q1'];

  it('bez potvrzení obsahu se nic nepublikuje', async () => {
    const { paths } = await runToReports();
    await expect(
      publishContent({ workRoot, publicDir, testId: ID, allowSynthetic: true }),
    ).rejects.toBeInstanceOf(PublishError);
    await confirmContent(paths, ALL.slice(0, 2));
    await expect(
      publishContent({ workRoot, publicDir, testId: ID, allowSynthetic: true }),
    ).rejects.toThrow(/section-2-q1/);
    expect(existsSync(join(publicDir, 'tests', ID))).toBe(false);
    expect((await readJson(join(publicDir, 'tests', 'catalog.json'))).tests).toEqual([]);
  });

  it('brána kontroly proti PDF: publish-content odmítne FAIL, zastaralou zprávu i chybějící soupis skutečného testu', async () => {
    const { paths } = await runToReports();
    await confirmContent(paths, ALL);
    const render = join(paths.dir, 'render');
    await mkdir(render, { recursive: true });
    const manifest = JSON.stringify({
      schemaVersion: 2,
      testId: ID,
      pdfFile: 'x.pdf',
      pdfSha256: 'p',
      contexts: [],
      questions: [],
    });
    await writeFile(join(render, 'manifest.json'), manifest);
    const { createHash } = await import('node:crypto');
    const sha = (t: string) => createHash('sha256').update(t).digest('hex');
    const ir = await readFile(paths.ir, 'utf8');
    const report = (fail: number, irSha = sha(ir)) =>
      JSON.stringify({
        schemaVersion: 1,
        testId: ID,
        tool: 't',
        pdfSha256: 'p',
        manifestSha256: sha(manifest),
        irSha256: irSha,
        summary: { pass: 0, fail, review: 0, total: 0 },
        limits: [],
        pageFindings: [],
        questions: [],
      });
    const publish = () => publishContent({ workRoot, publicDir, testId: ID, allowSynthetic: true });

    await mkdir(paths.reviewDir, { recursive: true });
    await expect(publish()).rejects.toThrow(/Chybí zpráva o kontrole/);
    await writeFile(join(paths.reviewDir, 'verify-report.json'), report(0, 'jiny-hash'));
    await expect(publish()).rejects.toThrow(/zastaralá/);
    // FAIL v otázce
    const failing = JSON.parse(report(1));
    failing.questions = [
      {
        number: 1,
        id: 'x',
        status: 'FAIL',
        findings: [{ check: 'text', level: 'FAIL', message: 'm' }],
        pngSha256: null,
        htmlSha256: null,
      },
    ];
    await writeFile(join(paths.reviewDir, 'verify-report.json'), JSON.stringify(failing));
    await expect(publish()).rejects.toThrow(/FAIL/);
    expect(existsSync(join(publicDir, 'tests', ID))).toBe(false);
    // Smazání soupisu bránu nevypne: skutečný (nesyntetický) test bez soupisu se odmítne.
    const { checkVerifyGate } = await import('./scio/verify/gate');
    await rm(render, { recursive: true, force: true });
    expect((await checkVerifyGate(paths))[0]).toContain('Chybí soupis');
    expect(await checkVerifyGate(paths, { synthetic: true })).toEqual([]);
  });

  it('publikuje obsah bez klíče: test.json nemá klíč, verze je stabilní hash, validace projde', async () => {
    const { paths } = await runToReports();
    await confirmContent(paths, ALL);
    const test = await publishContent({ workRoot, publicDir, testId: ID, allowSynthetic: true });
    expect(test.answerKey).toBeNull();
    expect(test.contentVersion).toMatch(/^[0-9a-f]{16}$/);
    const onDisk = await readJson(join(publicDir, 'tests', ID, 'test.json'));
    expect(onDisk.answerKey).toBeUndefined();
    expect(JSON.stringify(onDisk)).not.toMatch(/candidate|bold|correct|answer/i);
    expect(onDisk.sections[0].timeLimitSeconds).toBeNull(); // limit nebyl dodán → neověřen
    expect(existsSync(join(publicDir, 'tests', ID, 'answer-key.json'))).toBe(false);
    expect((await validateContent(publicDir, { allowSynthetic: true })).ok).toBe(true);
    // Opětovná publikace je odmítnuta.
    await expect(
      publishContent({ workRoot, publicDir, testId: ID, allowSynthetic: true }),
    ).rejects.toThrow(/už je publikován/);
  });

  describe('výměna publikovaného obsahu (--replace)', () => {
    const publish = (replace = true) =>
      publishContent({ workRoot, publicDir, testId: ID, allowSynthetic: true, replace });
    /** Všechny soubory v public/ jako text → base64 (otisk stavu). */
    const publicState = async () => {
      const out: Record<string, string> = {};
      const entries = await readdir(publicDir, { recursive: true, withFileTypes: true });
      for (const e of entries)
        if (e.isFile()) {
          const file = join(e.parentPath, e.name);
          out[file] = (await readFile(file)).toString('base64');
        }
      return out;
    };
    async function changedVersion() {
      const { paths } = await runToReports();
      await confirmContent(paths, ALL);
      const old = await publish(false);
      const image = join(paths.questionsDir, 'section-1-q1.png');
      await writeFile(image, Buffer.concat([PNG_BYTES, Buffer.from('nova verze')]));
      const meta = await readJson(paths.meta);
      await writeFile(paths.meta, JSON.stringify({ ...meta, timeLimits: { 'section-1': 600 } }));
      return { paths, old, image };
    }

    it('vymění obrázky i metadata a nenechá po sobě pracovní soubory', async () => {
      const { old, image } = await changedVersion();
      const next = await publish();
      expect(next.contentVersion).not.toBe(old.contentVersion);
      expect(next.sections[0]?.timeLimitSeconds).toBe(600);
      const published = join(publicDir, 'tests', ID, 'questions', 'section-1-q1.png');
      expect(await readFile(published)).toEqual(await readFile(image));
      expect((await validateContent(publicDir, { allowSynthetic: true })).ok).toBe(true);
      expect(await readdir(join(workRoot, '.publish'))).toEqual([]);
    });

    it('chyba při přípravě nové verze nechá původní beze změny', async () => {
      const { image } = await changedVersion();
      const before = await publicState();
      await writeFile(image, 'není PNG');
      await expect(publish()).rejects.toThrow(/není PNG/);
      expect(await publicState()).toEqual(before);
    });

    it('chyba až po výměně vrátí původní verzi', async () => {
      await changedVersion();
      await writeFile(join(publicDir, 'leak.pdf'), 'x');
      const before = await publicState();
      await expect(publish()).rejects.toThrow(/leak\.pdf/);
      expect(await publicState()).toEqual(before);
    });

    it('vymění test, i když jeho podadresář někdo sleduje (běžící vite; ve Windows EPERM)', async () => {
      const { image } = await changedVersion();
      const questions = join(publicDir, 'tests', ID, 'questions');
      const watcher = watch(questions, () => {});
      try {
        await publish();
      } finally {
        watcher.close();
      }
      expect(await readFile(join(questions, 'section-1-q1.png'))).toEqual(await readFile(image));
    });

    it('chyba uprostřed kopírování vrátí původní verzi celou', async () => {
      const { paths } = await changedVersion();
      const target = join(publicDir, 'tests', ID, 'questions');
      // Druhý obrázek nejde zapsat (na jeho místě je adresář); první už v tu chvíli vyměněný je.
      const blocked = join(target, 'section-1-q2.png');
      const old = await readFile(join(target, 'section-1-q1.png'));
      expect(await readFile(join(paths.questionsDir, 'section-1-q1.png'))).not.toEqual(old);
      await rm(blocked);
      await mkdir(blocked);
      const before = await publicState();
      await expect(publish()).rejects.toThrow(/section-1-q2/);
      expect(await publicState()).toEqual(before);
      expect(await readdir(join(workRoot, '.publish'))).toEqual([]);
    });

    /** Stav po pádu uprostřed výměny: záloha a zpola přepsaný cíl. */
    async function crashed(complete: boolean) {
      await changedVersion();
      const target = join(publicDir, 'tests', ID);
      const before = await publicState();
      const backup = join(workRoot, '.publish', `${ID}.old`);
      await cp(target, backup, { recursive: true });
      if (complete) {
        await writeFile(`${backup}.complete`, '');
        await writeFile(join(target, 'questions', 'section-1-q1.png'), 'zpola');
        await rm(join(target, 'test.json'));
      } else await rm(join(backup, 'test.json'));
      return before;
    }

    it('přerušená výměna: celá záloha se při dalším spuštění vrátí', async () => {
      const before = await crashed(true);
      await expect(publish(false)).rejects.toThrow(/už je publikován/);
      expect(await publicState()).toEqual(before);
      expect(await readdir(join(workRoot, '.publish'))).toEqual([]);
    });

    it('nedokončená záloha se zahodí a publikovaný test zůstane', async () => {
      const before = await crashed(false);
      await expect(publish(false)).rejects.toThrow(/už je publikován/);
      expect(await publicState()).toEqual(before);
    });

    it('test s publikovaným klíčem odmítne vyměnit', async () => {
      await changedVersion();
      await writeFile(join(publicDir, 'tests', ID, 'answer-key.json'), '{}');
      const before = await publicState();
      await expect(publish()).rejects.toThrow(/answer-key\.json/);
      expect(await publicState()).toEqual(before);
    });
  });

  it('bez allowSynthetic se syntetický test do produkce nedostane a změny se vrátí zpět', async () => {
    const { paths } = await runToReports();
    await confirmContent(paths, ALL);
    await expect(publishContent({ workRoot, publicDir, testId: ID })).rejects.toBeInstanceOf(
      PublishError,
    );
    expect(existsSync(join(publicDir, 'tests', ID))).toBe(false);
    expect((await readJson(join(publicDir, 'tests', 'catalog.json'))).tests).toEqual([]);
  });

  it('rollback: zakázaný soubor v public/ zastaví publikaci a vrátí katalog', async () => {
    const { paths } = await runToReports();
    await confirmContent(paths, ALL);
    await writeFile(join(publicDir, 'leak.pdf'), 'x');
    await expect(
      publishContent({ workRoot, publicDir, testId: ID, allowSynthetic: true }),
    ).rejects.toThrow(/leak\.pdf/);
    expect(existsSync(join(publicDir, 'tests', ID))).toBe(false);
    expect((await readJson(join(publicDir, 'tests', 'catalog.json'))).tests).toEqual([]);
  });

  it('meta.json s limitem pro neexistující oddíl je odmítnut; ověřený limit se přenese', async () => {
    const { paths } = await runToReports();
    await confirmContent(paths, ALL);
    const meta = await readJson(paths.meta);
    await writeFile(paths.meta, JSON.stringify({ ...meta, timeLimits: { nonsense: 600 } }));
    await expect(
      publishContent({ workRoot, publicDir, testId: ID, allowSynthetic: true }),
    ).rejects.toThrow(/neznámý oddíl/);
    await writeFile(paths.meta, JSON.stringify({ ...meta, timeLimits: { 'section-1': 600 } }));
    const test = await publishContent({ workRoot, publicDir, testId: ID, allowSynthetic: true });
    expect(test.sections.map((s) => s.timeLimitSeconds)).toEqual([600, null]);
  });

  describe('publikace klíče (samostatný krok)', () => {
    async function publishedContent() {
      const { paths } = await runToReports();
      await confirmContent(paths, ALL);
      const test = await publishContent({ workRoot, publicDir, testId: ID, allowSynthetic: true });
      return { paths, test };
    }
    const keyItems = (items: Array<[string, 'confirmed' | 'corrected', string]>) =>
      JSON.stringify({
        schemaVersion: 1,
        testId: ID,
        items: items.map(([questionId, decision, answer]) => ({ questionId, decision, answer })),
      });

    it('bez potvrzení nebo s nevyplněnou šablonou se klíč nepublikuje', async () => {
      const { paths } = await publishedContent();
      await expect(
        publishKey({ workRoot, publicDir, testId: ID, allowSynthetic: true }),
      ).rejects.toThrow(/key-confirmations\.json/);
      await writeFile(
        paths.keyConfirmations,
        await readFile(join(paths.reviewDir, 'key-confirmations.template.json')),
      );
      await expect(
        publishKey({ workRoot, publicDir, testId: ID, allowSynthetic: true }),
      ).rejects.toBeInstanceOf(PublishError);
      expect(existsSync(join(publicDir, 'tests', ID, 'answer-key.json'))).toBe(false);
    });

    it('částečné potvrzení nestačí', async () => {
      const { paths } = await publishedContent();
      await writeFile(paths.keyConfirmations, keyItems([['section-1-q1', 'confirmed', 'A']]));
      await expect(
        publishKey({ workRoot, publicDir, testId: ID, allowSynthetic: true }),
      ).rejects.toThrow(/Nepotvrzené otázky \(2\)/);
      expect(existsSync(join(publicDir, 'tests', ID, 'answer-key.json'))).toBe(false);
    });

    it('úplné potvrzení vytvoří ověřený, použitelný klíč a nezmění verzi obsahu', async () => {
      const { paths, test } = await publishedContent();
      await writeFile(
        paths.keyConfirmations,
        keyItems([
          ['section-1-q1', 'confirmed', 'A'],
          ['section-1-q2', 'corrected', 'B'], // uživatel opravil kandidáta C
          ['section-2-q1', 'confirmed', 'B'],
        ]),
      );
      await publishKey({
        workRoot,
        publicDir,
        testId: ID,
        allowSynthetic: true,
        now: new Date('2026-03-03T10:00:00Z'),
      });

      const published = parseTestDefinition(
        await readJson(join(publicDir, 'tests', ID, 'test.json')),
      );
      const key = parseAnswerKey(await readJson(join(publicDir, 'tests', ID, 'answer-key.json')));
      expect(published.ok && key.ok).toBe(true);
      if (!published.ok || !key.ok) return;
      expect(published.data.contentVersion).toBe(test.contentVersion);
      expect(published.data.answerKey).toEqual({ file: 'answer-key.json', status: 'verified' });
      expect(key.data.answers).toEqual({
        'section-1-q1': 'A',
        'section-1-q2': 'B',
        'section-2-q1': 'B',
      });
      expect(checkAnswerKey(published.data, key.data).usable).toBe(true);
      expect((await validateContent(publicDir, { allowSynthetic: true })).ok).toBe(true);
      // Nelze přepsat.
      await expect(
        publishKey({ workRoot, publicDir, testId: ID, allowSynthetic: true }),
      ).rejects.toThrow(/už má publikovaný klíč/);
    });

    it('bodování z meta.json přežije publikaci klíče a nezmění verzi obsahu', async () => {
      const { paths, test } = await publishedContent();
      const meta = (await readJson(paths.meta)) as object;
      await writeFile(paths.meta, JSON.stringify({ ...meta, scoring: makeScoring() }));
      const again = await publishContent({
        workRoot,
        publicDir,
        testId: ID,
        allowSynthetic: true,
        replace: true,
      });
      expect(again.contentVersion).toBe(test.contentVersion);
      await writeFile(
        paths.keyConfirmations,
        keyItems([
          ['section-1-q1', 'confirmed', 'A'],
          ['section-1-q2', 'confirmed', 'C'],
          ['section-2-q1', 'confirmed', 'B'],
        ]),
      );
      await publishKey({ workRoot, publicDir, testId: ID, allowSynthetic: true });
      const raw = (await readJson(join(publicDir, 'tests', ID, 'test.json'))) as object;
      expect(raw).toMatchObject({ scoring: makeScoring(), contentVersion: test.contentVersion });
    });

    it('publishScoring změní jen bodování, i když je klíč publikovaný; při chybě nechá původní', async () => {
      const { paths, test } = await publishedContent();
      await writeFile(
        paths.keyConfirmations,
        keyItems([
          ['section-1-q1', 'confirmed', 'A'],
          ['section-1-q2', 'confirmed', 'C'],
          ['section-2-q1', 'confirmed', 'B'],
        ]),
      );
      const options = { workRoot, publicDir, testId: ID, allowSynthetic: true };
      await publishKey(options);
      await expect(publishScoring(options)).rejects.toThrow(/neobsahuje bodování/);
      const meta = (await readJson(paths.meta)) as object;
      const setScoring = (scoring: unknown) =>
        writeFile(paths.meta, JSON.stringify({ ...meta, scoring }));
      const keyPath = join(publicDir, 'tests', ID, 'answer-key.json');
      const keyBefore = await readFile(keyPath, 'utf8');
      await setScoring(makeScoring());
      expect((await publishScoring(options)).contentVersion).toBe(test.contentVersion);
      const testPath = join(publicDir, 'tests', ID, 'test.json');
      expect(await readJson(testPath)).toMatchObject({
        scoring: makeScoring(),
        answerKey: { status: 'verified' },
      });
      expect(await readFile(keyPath, 'utf8')).toBe(keyBefore);
      // Jiné body pod stejnou verzí by zneplatnily uložené výsledky.
      const before = await readFile(testPath, 'utf8');
      await setScoring(makeScoring({ wrong: 0 }));
      await expect(publishScoring(options)).rejects.toThrow(/verze/);
      expect(await readFile(testPath, 'utf8')).toBe(before);
    });

    it('poškozený soubor potvrzení klíče: chyba necituje obsah', async () => {
      const { paths } = await publishedContent();
      await writeFile(paths.keyConfirmations, '{"answer": "TAJNE" oops');
      const error = await publishKey({
        workRoot,
        publicDir,
        testId: ID,
        allowSynthetic: true,
      }).catch((e: unknown) => String(e));
      expect(error).toMatch(/neplatný JSON/);
      expect(error).not.toMatch(/TAJNE|oops/);
    });

    it('„confirmed“ proti kandidátu je odmítnuto a nic se nezapíše', async () => {
      const { paths } = await publishedContent();
      await writeFile(
        paths.keyConfirmations,
        keyItems([
          ['section-1-q1', 'confirmed', 'B'], // kandidát je A
          ['section-1-q2', 'confirmed', 'C'],
          ['section-2-q1', 'confirmed', 'B'],
        ]),
      );
      await expect(
        publishKey({ workRoot, publicDir, testId: ID, allowSynthetic: true }),
      ).rejects.toThrow(/neodpovídá kandidátovi/);
      expect(existsSync(join(publicDir, 'tests', ID, 'answer-key.json'))).toBe(false);
    });
  });

  it('celý řetězec: v public/ po publikaci není PDF, draft, potvrzení ani sestava; aplikace test načte', async () => {
    const { paths } = await runToReports();
    await confirmContent(paths, ALL);
    await publishContent({ workRoot, publicDir, testId: ID, allowSynthetic: true });

    const listing: string[] = [];
    const walk = async (dir: string, prefix = '') => {
      for (const e of await readdir(dir, { withFileTypes: true })) {
        if (e.isDirectory()) await walk(join(dir, e.name), `${prefix}${e.name}/`);
        else listing.push(`${prefix}${e.name}`);
      }
    };
    await walk(publicDir);
    expect(listing.sort()).toEqual(
      [
        `tests/${ID}/questions/section-1-q1.png`,
        `tests/${ID}/questions/section-1-q2.png`,
        `tests/${ID}/questions/section-2-q1.png`,
        `tests/${ID}/test.json`,
        'tests/catalog.json',
      ].sort(),
    );

    // Skutečný načítač aplikace nad skutečnými soubory.
    const base = 'https://example.test/app/';
    const fetchFn: FetchFn = async (url) => {
      const file = join(publicDir, url.replace(base, ''));
      try {
        return new Response(await readFile(file), { status: 200 });
      } catch {
        return new Response('', { status: 404 });
      }
    };
    const items = await loadCatalog({ catalogUrl: new URL(`${base}tests/catalog.json`), fetchFn });
    expect(items).toHaveLength(1);
    const item = items[0]!;
    // Metadata v tomto testu nejsou ověřená (`verified: false`), takže test má otázky, ale zůstává
    // „Připravuje se“: neověřený test se v běžném režimu nespustí.
    expect(isValid(item) && item.status).toBe('upcoming');
    expect(isValid(item) && item.test.sections.length).toBeGreaterThan(0);
  });
});

/* ------------------------------------------------------------------ */
/* Skutečné vykreslení v prohlížeči (přeskočí se, pokud Edge není)      */
/* ------------------------------------------------------------------ */

const EDGE_PATHS = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const hasEdge = EDGE_PATHS.some((p) => existsSync(p));

noteSkip(!hasEdge, 'Microsoft Edge nebyl nalezen, proto se přeskočí vykreslení v prohlížeči.');

describe.skipIf(!hasEdge)('vykreslení v prohlížeči', () => {
  it(
    'všechny možnosti mají stejnou váhu, barvu a styl a výstup je platný PNG',
    { timeout: 60_000 },
    async () => {
      const { chromium } = await import('playwright-core');
      const { reconstruction } = await runToReports();
      const browser = await chromium.launch({ channel: 'msedge', headless: true });
      try {
        const page = await browser.newPage();
        for (const q of reconstruction.document.questions) {
          await page.setContent(questionHtml(q));
          const styles = await page.$$eval('#question .option, #question .option *', (els) =>
            els.map((el) => {
              const s = getComputedStyle(el);
              return `${s.fontWeight}|${s.fontStyle}|${s.color}|${s.textDecorationLine}|${s.backgroundColor}`;
            }),
          );
          expect(new Set(styles).size).toBeLessThanOrEqual(3); // .option, .label, .text; vždy bez tučnosti
          const weights = await page.$$eval('#question *', (els) =>
            els.map((e) => getComputedStyle(e).fontWeight),
          );
          expect(new Set(weights)).toEqual(new Set(['400']));
          const options = await page.$$eval('#question .option .text', (els) =>
            els.map((e) => {
              const s = getComputedStyle(e);
              return `${s.fontWeight}|${s.color}|${s.fontFamily}`;
            }),
          );
          expect(new Set(options).size).toBe(1);
        }
      } finally {
        await browser.close();
      }
    },
  );

  it('browserRenderer vytvoří soubory PNG', { timeout: 60_000 }, async () => {
    const { browserRenderer } = await import('./render');
    const { reconstruction } = await runToReports();
    const out = join(root, 'real-render');
    const files = await browserRenderer().render(reconstruction.document, out);
    expect(files).toHaveLength(3);
    for (const f of files) {
      const bytes = await readFile(join(out, f));
      expect(bytes.subarray(1, 4).toString('latin1')).toBe('PNG');
      expect(bytes.length).toBeGreaterThan(1000);
    }
  });
});
