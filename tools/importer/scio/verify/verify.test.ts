// @vitest-environment node
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { workPaths } from '../../workdir';
import { noteSkip } from '../../skipNotice';
import { bridgeTest } from '../bridge';
import {
  bagDiff,
  checkFormatting,
  checkBlanks,
  checkGlyphs,
  checkLayout,
  checkOptionMarks,
  checkOptionStyles,
  consume,
  splitChunks,
  sumStatus,
  type Item,
} from './checks';
import type { RenderedQuestion } from './dom';
import { checkVerifyGate } from './gate';
import { manifestSchema } from './manifest';
import { checkChoiceLabels, checkNumberedItems, type PLine } from './paragraphCheck';
import { components, decodePng, encodePng, type Img } from './pixels';
import { resolvePoppler } from './poppler';
import { sha256, verifyTest, type VerifyReport } from './run';
import { stripWs } from './source';
import { checkSpaceSplits, tightBreaks } from './spaceCheck';

/* ------------------------------------------------------------------ */
/* Čisté kontroly: každá záměrná chyba musí být nalezena               */
/* ------------------------------------------------------------------ */

const text = (t: string, label = 'x'): Extract<Item, { kind: 'text' }> => ({
  kind: 'text',
  text: stripWs(t),
  label,
});

describe('kontrola textu proti zdroji (záměrné chyby)', () => {
  const source = stripWs('Pes štěká na kolemjdoucí. (A) červený (B) modrý');

  it('shodný text projde bez nálezu', () => {
    const r = consume(
      source,
      [text('Pes štěká na kolemjdoucí.'), text('(A)'), text('červený')],
      't',
    );
    expect(r.findings).toEqual([]);
  });

  it('změněné písmeno je FAIL', () => {
    const r = consume(source, [text('Pes štěká na kolemjdoucé.')], 't');
    expect(r.findings[0]?.level).toBe('FAIL');
  });

  it('chybějící slovo je FAIL', () => {
    const r = consume(source, [text('Pes na kolemjdoucí.')], 't');
    expect(r.findings[0]?.level).toBe('FAIL');
  });

  it('prohozené možnosti jsou FAIL', () => {
    const r = consume(
      stripWs('(A) červený (B) modrý'),
      [text('(A)'), text('modrý'), text('(B)'), text('červený')],
      't',
    );
    expect(r.findings.some((f) => f.level === 'FAIL')).toBe(true);
  });

  it('změněné znaménko ve vzorci je FAIL (rozdíl ve znacích)', () => {
    const src = stripWs('Platí 2 + 3 = 5');
    const r = consume(
      src,
      [{ kind: 'bag', chars: stripWs('Platí 2 − 3 = 5'), label: 'vzorec' }],
      't',
    );
    expect(r.findings[0]?.level).toBe('FAIL');
    expect(bagDiff('2+3', '2−3')).toContain('chybí');
  });

  it('stejné znaky ve vzorci v jiném pořadí nejsou shoda, ale REVIEW', () => {
    const r = consume(stripWs('2 l s ='), [{ ...text('l = 2s'), loose: true }], 't');
    expect(r.findings.map((f) => f.level)).toEqual(['REVIEW']);
  });

  it('v automaticky převedeném textu je přehození čísel FAIL, REVIEW jen u vzorců (loose)', () => {
    const strict = consume(stripWs('poměr 6 : 1'), [text('poměr 1 : 6')], 't');
    expect(strict.findings.map((f) => f.level)).toEqual(['FAIL']);
    const loose = consume(stripWs('poměr 6 : 1'), [{ ...text('poměr 1 : 6'), loose: true }], 't');
    expect(loose.findings.map((f) => f.level)).toEqual(['REVIEW']);
  });

  it('počet vynechaných míst musí odpovídat zdroji', () => {
    const items = [text('Pes ______ a ______ ven.')];
    expect(checkBlanks(stripWs('Pes ______ a ______ ven.'), items)).toEqual([]);
    const dropped = checkBlanks(stripWs('Pes ______ a ______ ven.'), [text('Pes ______ a ven.')]);
    expect(dropped[0]).toMatchObject({ check: 'blanks', level: 'FAIL' });
  });

  it('prohození znaků v prostém textu bez číslic je FAIL, ne REVIEW', () => {
    const r = consume(stripWs('abc def'), [text('abd cef')], 't');
    expect(r.findings[0]?.level).toBe('FAIL');
  });

  it('číslování: záhlaví otázek se dělí jen podle známých čísel a každé jen jednou', () => {
    const raw = 'hlavička\n1.\nzadání\n(A) a\n2.\nzadání 2\n7.\nnic\n';
    const { chunks, order } = splitChunks(raw, [1, 2]);
    expect(order).toEqual([1, 2]);
    expect(chunks.get(2)).toContain('nic');
  });
});

describe('kontrola formátování a vzhledu', () => {
  it('chybějící kurzíva je FAIL', () => {
    const f = checkFormatting(
      'Zadání',
      { italic: 'ab', bold: '', underline: '' },
      { italic: 'a', bold: '', underline: '' },
    );
    expect(f.map((x) => x.check)).toEqual(['format-italic']);
    expect(f[0]?.level).toBe('FAIL');
  });

  it('podtržená tečka za podtrženým slovem je FAIL', () => {
    const f = checkFormatting(
      'Zadání',
      { italic: '', bold: '', underline: 'náklonnost' },
      { italic: '', bold: '', underline: 'náklonnost.' },
    );
    expect(f.map((x) => x.check)).toEqual(['format-underline']);
  });

  it('shodné formátování nemá nález', () => {
    expect(
      checkFormatting(
        'Z',
        { italic: 'a', bold: 'b', underline: 'c' },
        { italic: 'a', bold: 'b', underline: 'c' },
      ),
    ).toEqual([]);
  });

  const base = (styles: string[]): RenderedQuestion => ({
    missingGlyphs: [],
    contexts: [],
    stem: [],
    headings: [],
    paragraphs: [],
    splitNumbers: [],
    spaced: [],
    crops: [],
    options: styles.map((style, i) => ({
      label: 'ABCD'[i]!,
      group: 'g1',
      style,
      text: 'x',
      marks: [],
      italic: '',
      bold: '',
      underline: '',
      mathy: false,
      images: 0,
      cropIds: [],
      columns: null,
    })),
    layout: {
      overflowX: false,
      outsideOptions: 0,
      overlaps: 0,
      brokenImages: 0,
      width: 600,
      height: 300,
    },
  });

  it('chybějící glyf je FAIL', () => {
    const q = base(['400']);
    expect(checkGlyphs(q)).toEqual([]);
    q.missingGlyphs = ['\u0378'];
    expect(checkGlyphs(q)[0]).toMatchObject({ check: 'glyphs', level: 'FAIL' });
  });

  it('tučná nebo jinak vyznačená možnost je FAIL (únik klíče)', () => {
    expect(checkOptionStyles(base(['400', '400', '700', '400']))[0]?.level).toBe('FAIL');
    expect(checkOptionStyles(base(['400', '400', '400', '400']))).toEqual([]);
  });

  it('značka tučného písma nebo rámečku v možnosti je FAIL i když ji CSS v obrázku potlačí', () => {
    const q = base(['400', '400']);
    q.options[1]!.marks = ['b'];
    expect(checkOptionMarks(q)[0]?.level).toBe('FAIL');
    expect(checkOptionMarks(base(['400']))).toEqual([]);
  });

  it('přetečení, překryv a nenačtený výřez jsou FAIL', () => {
    const q = base(['400']);
    q.layout = { ...q.layout, overflowX: true, overlaps: 1, brokenImages: 1 };
    expect(
      checkLayout(q)
        .map((f) => f.check)
        .sort(),
    ).toEqual(['figure', 'overflow', 'overlap']);
    expect(sumStatus(checkLayout(q))).toBe('FAIL');
  });

  it('stav: bez nálezu PASS, jen REVIEW = REVIEW, jakýkoli FAIL = FAIL', () => {
    expect(sumStatus([])).toBe('PASS');
    expect(sumStatus([{ check: 'a', level: 'REVIEW', message: '' }])).toBe('REVIEW');
    expect(
      sumStatus([
        { check: 'a', level: 'REVIEW', message: '' },
        { check: 'b', level: 'FAIL', message: '' },
      ]),
    ).toBe('FAIL');
  });
});

/* ------------------------------------------------------------------ */
/* Brána před publikací                                                */
/* ------------------------------------------------------------------ */

describe('brána publikace (zastaralá zpráva, FAIL, REVIEW)', () => {
  let root: string;
  const id = 'osp-test';
  const sha = (s: string) => sha256(s);

  async function setup(status: 'PASS' | 'FAIL' | 'REVIEW') {
    root = await mkdtemp(join(tmpdir(), 'scio-gate-'));
    const paths = workPaths(root, id);
    await mkdir(join(paths.dir, 'render', 'html'), { recursive: true });
    await mkdir(paths.questionsDir, { recursive: true });
    await mkdir(paths.reviewDir, { recursive: true });
    const manifest = {
      schemaVersion: 2,
      testId: id,
      pdfFile: 'x.pdf',
      pdfSha256: 'p',
      contexts: [],
      questions: [
        {
          id: 'q-01',
          number: 1,
          page: 1,
          status: 'rendered',
          reasons: [],
          blocked: [],
          usesCrops: false,
          area: { x0: 0, x1: 1, y0: 0, y1: 1 },
          contextIds: [],
          crops: [],
          htmlFile: 'render/html/q-01.html',
          pngFile: 'questions/q-01.png',
        },
      ],
    };
    const manifestText = JSON.stringify(manifest);
    await writeFile(join(paths.dir, 'render', 'manifest.json'), manifestText);
    await writeFile(join(paths.dir, 'render', 'html', 'q-01.html'), '<p>x</p>');
    await writeFile(join(paths.questionsDir, 'q-01.png'), 'png');
    await writeFile(paths.ir, '{}');
    const report = {
      schemaVersion: 1,
      testId: id,
      tool: 't',
      pdfSha256: 'p',
      manifestSha256: sha(manifestText),
      irSha256: sha('{}'),
      summary: { pass: 0, fail: 0, review: 0, total: 1 },
      limits: [],
      pageFindings: [],
      questions: [
        {
          number: 1,
          id: 'q-01',
          status,
          findings: status === 'PASS' ? [] : [{ check: 'c', level: status, message: 'm' }],
          pngSha256: sha('png'),
          htmlSha256: sha('<p>x</p>'),
        },
      ],
    };
    const text = JSON.stringify(report);
    await writeFile(join(paths.reviewDir, 'verify-report.json'), text);
    return { paths, text };
  }
  afterAll(async () => {
    if (root) await rm(root, { recursive: true, force: true });
  });

  it('skutečný test bez soupisu se odmítne, jen syntetický projde', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'scio-gate-'));
    expect((await checkVerifyGate(workPaths(dir, 'osp-x')))[0]).toContain('Chybí soupis');
    expect(await checkVerifyGate(workPaths(dir, 'synthetic-x'), { synthetic: true })).toEqual([]);
    await rm(dir, { recursive: true, force: true });
  });

  it('PASS projde', async () => {
    const { paths } = await setup('PASS');
    expect(await checkVerifyGate(paths)).toEqual([]);
  });

  it('chybějící zpráva se odmítne', async () => {
    const { paths } = await setup('PASS');
    await rm(join(paths.reviewDir, 'verify-report.json'));
    expect((await checkVerifyGate(paths))[0]).toContain('Chybí zpráva');
  });

  it('FAIL se odmítne', async () => {
    const { paths } = await setup('FAIL');
    expect((await checkVerifyGate(paths)).join(' ')).toContain('FAIL');
  });

  it('nevyřešené REVIEW se odmítne, uzavření uživatelem ho pustí jen pro tutéž zprávu', async () => {
    const { paths, text } = await setup('REVIEW');
    expect((await checkVerifyGate(paths)).join(' ')).toContain('Nevyřešené REVIEW');
    const res = (reportSha256: string, state: 'TODO' | 'accepted') => ({
      schemaVersion: 1,
      testId: id,
      reportSha256,
      questions: { '1': state },
      pages: {},
    });
    const file = join(paths.reviewDir, 'verify-resolutions.json');
    await writeFile(file, JSON.stringify(res(sha(text), 'TODO')));
    expect((await checkVerifyGate(paths)).join(' ')).toContain('Nevyřešené REVIEW u otázek: 1');
    await writeFile(file, JSON.stringify(res('jiny-hash', 'accepted')));
    expect((await checkVerifyGate(paths)).join(' ')).toContain('jiné (starší) zprávě');
    await writeFile(file, JSON.stringify(res(sha(text), 'accepted')));
    expect(await checkVerifyGate(paths)).toEqual([]);
  });

  it('zastaralá zpráva (změněný obrázek, HTML nebo ir.json) se odmítne', async () => {
    const { paths } = await setup('PASS');
    await writeFile(join(paths.questionsDir, 'q-01.png'), 'zmenene');
    expect((await checkVerifyGate(paths)).join(' ')).toContain('obrázek otázky 1 má jiný hash');
    await writeFile(join(paths.questionsDir, 'q-01.png'), 'png');
    await writeFile(join(paths.dir, 'render', 'html', 'q-01.html'), '<p>y</p>');
    expect((await checkVerifyGate(paths)).join(' ')).toContain('HTML otázky 1');
    await writeFile(join(paths.dir, 'render', 'html', 'q-01.html'), '<p>x</p>');
    await writeFile(paths.ir, '{"a":1}');
    expect((await checkVerifyGate(paths)).join(' ')).toContain('ir.json');
  });
});

/* ------------------------------------------------------------------ */
/* Záměrné chyby v celém průchodu (skutečné PDF, pdftotext, prohlížeč) */
/* ------------------------------------------------------------------ */

/** Kontrola běží jen s Popplerem (ne Xpdf); bez něj se průchody se skutečným PDF přeskočí. */
const hasTool = await resolvePoppler().then(
  () => true,
  () => false,
);

noteSkip(
  !hasTool,
  'Poppler (pdftotext, pdftoppm) nebyl nalezen, proto se přeskočí kontroly nad skutečnými PDF.',
);
noteSkip(
  !existsSync(resolve('docs')) ||
    !readdirSync(resolve('docs')).some((f) => /^OSP_.*\.pdf$/.test(f)),
  'zdrojová PDF (docs/OSP_*.pdf) nejsou v gitu, proto se přeskočí kontroly nad skutečnými PDF.',
);

interface Scenario {
  root: string;
  pdf: string;
  testId: string;
  baseline: VerifyReport;
  html: Map<string, string>;
  manifest: ReturnType<typeof manifestSchema.parse>;
}

/** Převede PDF bez ručního přepisu (jen automaticky rekonstruované otázky) a spustí základní kontrolu. */
async function prepare(file: string, testId: string, withBaseline = true): Promise<Scenario> {
  const pdf = resolve('docs', file);
  const root = await mkdtemp(join(tmpdir(), 'scio-verify-'));
  await bridgeTest({
    pdfPath: pdf,
    testId,
    workRoot: root,
    meta: { title: 'Test', source: file, date: null, dateLabel: null, variant: null },
  });
  const baseline = withBaseline
    ? await verifyTest({ pdfPath: pdf, testId, workRoot: root })
    : (null as unknown as VerifyReport);
  const dir = workPaths(root, testId).dir;
  const manifest = manifestSchema.parse(
    JSON.parse(await readFile(join(dir, 'render', 'manifest.json'), 'utf8')),
  );
  const html = new Map<string, string>();
  for (const q of manifest.questions)
    if (q.htmlFile) html.set(q.id, await readFile(join(dir, q.htmlFile), 'utf8'));
  return { root, pdf, testId, baseline, html, manifest };
}

const OPT = (label: string) =>
  new RegExp(`(<li class="option" data-label="${label}"[^>]*>.*?<span class="text">)([^<]+)`, 's');

type Fault = {
  when: (h: string, sc: Scenario) => boolean;
  mutate: (h: string, sc: Scenario) => string;
  checks: string[];
};
/** Id prvního kontextu v HTML otázky, který je instrukce nebo společný text (ne část tabulky). */
const mainContext = (h: string, sc: Scenario) =>
  [...h.matchAll(/data-ctx="([^"]+)"/g)]
    .map((m) => m[1]!)
    .find((id) =>
      ['instruction', 'stimulus'].includes(
        sc.manifest.contexts.find((c) => c.id === id)?.kind ?? '',
      ),
    );

/** Vybere pro každou chybu jinou, základní kontrolou schválenou otázku a spustí kontrolu znovu. */
async function inject(sc: Scenario, faults: Record<string, Fault>) {
  const passing = sc.baseline.questions
    .filter((q) => q.status === 'PASS' && sc.html.has(q.id))
    .map((q) => q.id);
  const used = new Set<string>();
  const picked: Record<string, string> = {};
  const mutations = new Map<string, (h: string) => string>();
  for (const [name, f] of Object.entries(faults)) {
    const id = passing.find((i) => !used.has(i) && f.when(sc.html.get(i)!, sc));
    if (!id) continue;
    used.add(id);
    picked[name] = id;
    mutations.set(id, (h) => f.mutate(h, sc));
  }
  const mutated = await verifyTest({
    pdfPath: sc.pdf,
    testId: sc.testId,
    workRoot: sc.root,
    mutateHtml: (id, h) => mutations.get(id)?.(h) ?? h,
  });
  return { picked, mutated };
}

function expectFound(
  name: string,
  fault: Fault,
  picked: Record<string, string>,
  mutated: VerifyReport,
) {
  expect(picked[name], `v datech nebyla nalezena vhodná otázka pro „${name}“`).toBeDefined();
  const q = mutated.questions.find((x) => x.id === picked[name])!;
  const seen = JSON.stringify(q.findings.map((f) => f.check));
  expect(q.status, seen).toBe('FAIL');
  expect(
    q.findings.some((f) => fault.checks.includes(f.check)),
    seen,
  ).toBe(true);
}

const FAULTS: Record<string, Fault> = {
  letter: {
    when: (h) => OPT('A').test(h),
    mutate: (h) =>
      h.replace(
        OPT('A'),
        (_m, a: string, t: string) => `${a}${t.replace(/\p{L}/u, (c) => (c === 'x' ? 'y' : 'x'))}`,
      ),
    checks: ['text'],
  },
  word: {
    when: (h) => /<p class="stem">(\S+ ){4}\S+/.test(h),
    mutate: (h) => h.replace(/(<p class="stem">\S+ \S+ )\S+ /, '$1'),
    checks: ['text'],
  },
  swap: {
    when: (h) => OPT('A').test(h) && OPT('B').test(h),
    mutate: (h) => {
      const a = OPT('A').exec(h)![2]!;
      const b = OPT('B').exec(h)![2]!;
      return h
        .replace(OPT('A'), (_m, p: string) => `${p}${b}`)
        .replace(OPT('B'), (_m, p: string) => `${p}${a}`);
    },
    checks: ['text'],
  },
  bold: {
    when: (h) => OPT('C').test(h),
    mutate: (h) => h.replace(OPT('C'), (_m, p: string, t: string) => `${p}<b>${t}</b>`),
    checks: ['leak-markup', 'leak-style', 'format-bold'],
  },
  glyph: {
    when: (h) => OPT('D').test(h),
    mutate: (h) => h.replace(OPT('D'), (_m, p: string, t: string) => `${p}${t}\u0378`),
    checks: ['glyphs'],
  },
  blank: {
    when: (h) => /<p class="stem">[^<]*______/.test(h),
    mutate: (h) => h.replace(/______ ?/, ''),
    checks: ['blanks'],
  },
  frame: {
    when: (h) => OPT('B').test(h),
    mutate: (h) =>
      h.replace(
        OPT('B'),
        (_m, p: string, t: string) => `${p}<span style="border:2px solid #000">${t}</span>`,
      ),
    checks: ['leak-markup', 'leak-style'],
  },
  dot: {
    when: (h) => /<u>[^<]+<\/u>\./.test(h),
    mutate: (h) => h.replace(/<\/u>\./, '.</u>'),
    checks: ['format-underline'],
  },
  instruction: {
    when: (h, sc) => mainContext(h, sc) !== undefined,
    mutate: (h, sc) =>
      h.replace(
        new RegExp(`<div class="context" data-ctx="${mainContext(h, sc)}">[\\s\\S]*?</div>\\n?`),
        '',
      ),
    checks: ['context-assignment', 'context-text', 'text-leftover', 'context-render'],
  },
};

describe.skipIf(!existsSync(resolve('docs', 'OSP_2026-05_kveten_A.pdf')) || !hasTool)(
  'kontrola proti PDF: záměrné chyby v celém průchodu (květen 2026 A)',
  () => {
    let sc: Scenario;
    let picked: Record<string, string>;
    let mutated: VerifyReport;
    beforeAll(async () => {
      sc = await prepare('OSP_2026-05_kveten_A.pdf', 'osp-2026-05-kveten-a');
      ({ picked, mutated } = await inject(sc, FAULTS));
    }, 600_000);
    afterAll(async () => {
      if (sc) await rm(sc.root, { recursive: true, force: true });
    });

    it('základní průchod má u automaticky převedených otázek 0 FAIL', () => {
      expect(sc.baseline.summary.fail).toBe(0);
      expect(sc.baseline.summary.pass).toBeGreaterThanOrEqual(40);
    });

    for (const [name, fault] of Object.entries(FAULTS)) {
      it(`záměrná chyba „${name}“ je nalezena a otázka je FAIL`, () => {
        expectFound(name, fault, picked, mutated);
      });
    }

    it('chyba se projeví jen u upravené otázky (a u otázek se sdíleným kontextem)', () => {
      const touched = new Set(Object.values(picked));
      const base = new Map(sc.baseline.questions.map((q) => [q.id, q.status]));
      for (const q of mutated.questions) {
        if (touched.has(q.id) || q.status === base.get(q.id)) continue;
        expect(
          q.findings.every((f) => f.check === 'context-consistency'),
          q.id,
        ).toBe(true);
      }
    });
  },
);

describe.skipIf(!existsSync(resolve('docs', 'OSP_2026-04_duben_A.pdf')) || !hasTool)(
  'kontrola proti PDF: chybějící kurzíva (duben 2026 A)',
  () => {
    let sc: Scenario;
    let picked: Record<string, string>;
    let mutated: VerifyReport;
    const italic: Fault = {
      when: (h) => /class="stem">[^<]*<i>/.test(h),
      mutate: (h) => h.replace(/(class="stem">[^<]*)<i>([^<]*)<\/i>/, '$1$2'),
      checks: ['format-italic'],
    };
    beforeAll(async () => {
      sc = await prepare('OSP_2026-04_duben_A.pdf', 'osp-2026-04-duben-a');
      ({ picked, mutated } = await inject(sc, { italic }));
    }, 600_000);
    afterAll(async () => {
      if (sc) await rm(sc.root, { recursive: true, force: true });
    });

    it('základní průchod nemá FAIL', () => {
      expect(sc.baseline.summary.fail).toBe(0);
    });
    it('odstraněná kurzíva v zadání je FAIL', () => {
      expectFound('italic', italic, picked, mutated);
    });
  },
);

/* ------------------------------------------------------------------ */
/* Záměrné chyby ve výřezech (pixely a oblasti proti vykreslení Poppler) */
/* ------------------------------------------------------------------ */

type Manifest = ReturnType<typeof manifestSchema.parse>;

/** Upraví PNG vloženého výřezu v HTML otázky (a případně i zobrazenou šířku). */
function mapCrop(
  html: string,
  cropId: string,
  fn: (img: Img) => { img: Img; shownFactor?: number },
): string {
  return html.replace(/<img\b[^>]*>/g, (tag) => {
    if (!tag.includes('data-crop="' + cropId + '"')) return tag;
    const m = /src="data:image\/png;base64,([^"]+)"/.exec(tag);
    if (!m) return tag;
    const out = fn(decodePng(Buffer.from(m[1]!, 'base64')));
    let t = tag.replace(m[1]!, encodePng(out.img).toString('base64'));
    const k = out.shownFactor;
    if (k)
      t = t.replace(
        /width="(\d+)"/,
        (_x, w: string) => 'width="' + Math.round(Number(w) * k) + '"',
      );
    return t;
  });
}

const embeddedPng = (sc: Scenario, qid: string, cropId: string): Img | null => {
  const html = sc.html.get(qid);
  if (!html) return null;
  for (const tag of html.match(/<img\b[^>]*>/g) ?? []) {
    if (!tag.includes('data-crop="' + cropId + '"')) continue;
    const m = /src="data:image\/png;base64,([^"]+)"/.exec(tag);
    if (m) return decodePng(Buffer.from(m[1]!, 'base64'));
  }
  return null;
};

const cloneImg = (img: Img): Img => ({ ...img, data: Uint8Array.from(img.data) });

/** Zvětšení (nejbližší soused): jiné měřítko jedné možnosti. */
function scaleImg(img: Img, k: number): Img {
  const w = Math.round(img.width * k);
  const h = Math.round(img.height * k);
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      data[y * w + x] =
        img.data[
          Math.min(img.height - 1, Math.floor(y / k)) * img.width +
            Math.min(img.width - 1, Math.floor(x / k))
        ]!;
  return { width: w, height: h, data };
}

/** Vymaže nejmenší znak v horní části výrazu (exponent). */
function dropExponent(img: Img): Img | null {
  const comps = components(img, 3);
  if (comps.length < 4) return null;
  const c = comps.find(
    (k) => k.y1 < 0.45 * img.height && k.y1 - k.y0 < 0.5 * img.height && k.x0 > 0.15 * img.width,
  );
  if (!c) return null;
  const out = cloneImg(img);
  for (const i of c.px) out.data[i] = 255;
  return out;
}

/** Vodorovné čáry tabulky (řádky téměř celé tmavé): počátek a konec každé. */
function ruleRows(img: Img): Array<[number, number]> {
  const rows: Array<[number, number]> = [];
  let start = -1;
  for (let y = 0; y <= img.height; y++) {
    let dark = 0;
    if (y < img.height)
      for (let x = 0; x < img.width; x++) if (img.data[y * img.width + x]! < 140) dark++;
    const rule = y < img.height && dark > 0.6 * img.width;
    if (rule && start < 0) start = y;
    if (!rule && start >= 0) {
      rows.push([start, y - 1]);
      start = -1;
    }
  }
  return rows;
}

/** Vymaže obsah druhého řádku tabulky (mezi první a druhou vodorovnou čarou je první řádek). */
function dropTableRow(img: Img): Img | null {
  const rules = ruleRows(img);
  if (rules.length < 3) return null;
  const out = cloneImg(img);
  const y0 = rules[1]![1] + 1;
  const y1 = rules[2]![0] - 1;
  for (let y = y0; y <= y1; y++)
    for (let x = 0; x < img.width; x++) out.data[y * img.width + x] = 255;
  return out;
}

/** Řádek v prostřední části výřezu, kde inkoust pokračuje i do následujícího řádku (řez přes znak nebo čáru). */
function cutRowThroughInk(img: Img): number | null {
  const ink = (x: number, y: number) => img.data[y * img.width + x]! < 140;
  const mid = Math.round(img.height * 0.5);
  for (let d = 0; d < img.height * 0.2; d++)
    for (const y of d === 0 ? [mid] : [mid + d, mid - d])
      for (let x = 0; x < img.width; x++) if (ink(x, y) && ink(x, y + 1)) return y;
  return null;
}

interface CropFaults {
  picks: Record<string, string[]>;
  html: Map<string, Array<(h: string) => string>>;
  manifest: (m: Manifest) => Manifest;
}

/** Vybere pro záměrné chyby dosud schválené otázky a připraví úpravy (každá chyba na jiném výřezu). */
function planCropFaults(sc: Scenario): CropFaults {
  const pass = new Set(sc.baseline.questions.filter((q) => q.status === 'PASS').map((q) => q.id));
  const questions = sc.manifest.questions.filter((q) => pass.has(q.id) && q.htmlFile);
  const load = new Map<string, number>();
  const picks: Record<string, string[]> = {};
  const html = new Map<string, Array<(h: string) => string>>();
  const regionEdits: Array<(m: Manifest) => void> = [];
  const take = (name: string, qids: string[]) => {
    picks[name] = qids;
    for (const id of qids) load.set(id, (load.get(id) ?? 0) + 1);
  };
  const addHtml = (qid: string, fn: (h: string) => string) =>
    html.set(qid, [...(html.get(qid) ?? []), fn]);
  const optionsOf = (q: (typeof questions)[number]) => q.crops.filter((c) => c.role === 'option');
  /** Nejméně zatížená otázka se čtyřmi výřezy možností (a vyhovující podmínce). */
  const optionQuestion = (ok: (q: (typeof questions)[number]) => boolean = () => true) =>
    questions
      .filter((q) => optionsOf(q).length >= 4 && ok(q))
      .sort((x, y) => (load.get(x.id) ?? 0) - (load.get(y.id) ?? 0))[0];

  // useknutý zlomek: výřez poslední možnosti končí uprostřed výrazu (řez vede přes inkoust; PNG
  // i oblast jsou zkrácené shodně, takže se neprojeví jako rozdíl měřítka, ale jako útržek)
  {
    for (const q of questions
      .filter((x) => optionsOf(x).length >= 4)
      .sort((x, y) => (load.get(x.id) ?? 0) - (load.get(y.id) ?? 0))) {
      const c = optionsOf(q)[3]!;
      const img = embeddedPng(sc, q.id, c.id);
      const row = img ? cutRowThroughInk(img) : null;
      if (row === null) continue;
      take('fraction', [q.id]);
      addHtml(q.id, (h) =>
        mapCrop(h, c.id, (im) => ({
          img: { width: im.width, height: row + 1, data: im.data.slice(0, (row + 1) * im.width) },
        })),
      );
      regionEdits.push((m) => {
        const t = m.questions.find((x) => x.id === q.id)!.crops.find((x) => x.id === c.id)!;
        t.region.y0 += (img!.height - (row + 1)) / c.scale;
      });
      break;
    }
  }
  // zbytek rámečku: tmavý svislý pruh u levého okraje jedné možnosti
  {
    const q = optionQuestion();
    if (q) {
      const c = optionsOf(q)[1]!;
      take('frame', [q.id]);
      addHtml(q.id, (h) =>
        mapCrop(h, c.id, (img) => {
          const out = cloneImg(img);
          for (let y = 0; y < img.height; y++) {
            out.data[y * img.width] = 0;
            out.data[y * img.width + 1] = 0;
          }
          return { img: out };
        }),
      );
    }
  }
  // výřez s písmenem možnosti: oblast rozšířená doleva přes návěští (A)–(D)
  {
    const q = optionQuestion();
    if (q) {
      const c = optionsOf(q)[0]!;
      take('letter', [q.id]);
      regionEdits.push((m) => {
        m.questions.find((x) => x.id === q.id)!.crops.find((x) => x.id === c.id)!.region.x0 -= 40;
      });
    }
  }
  // jiné měřítko jedné možnosti
  {
    const q = optionQuestion();
    if (q) {
      const c = optionsOf(q)[2]!;
      take('scale', [q.id]);
      addHtml(q.id, (h) =>
        mapCrop(h, c.id, (img) => ({ img: scaleImg(img, 1.25), shownFactor: 1.25 })),
      );
    }
  }
  // chybějící exponent (na výřezu otázky, která není zatížená jinou chybou)
  for (const q of questions) {
    if (load.has(q.id)) continue;
    const c = q.crops.find((x) => {
      const img = embeddedPng(sc, q.id, x.id);
      return img ? dropExponent(img) !== null : false;
    });
    if (!c) continue;
    take('exponent', [q.id]);
    addHtml(q.id, (h) => mapCrop(h, c.id, (img) => ({ img: dropExponent(img)! })));
    break;
  }
  // chybějící řádek tabulky: výřez zadání nebo společný kontext s tabulkou (platí pro všechny jeho otázky)
  {
    const own = questions
      .filter((q) => !load.has(q.id))
      .flatMap((q) =>
        q.crops
          .filter((c) => c.role !== 'option')
          .map((c) => ({ ids: [q.id], crop: c, img: embeddedPng(sc, q.id, c.id) })),
      );
    const shared = sc.manifest.contexts
      .filter((c) => c.crop && !c.mergedInto)
      .map((c) => {
        const ids = questions
          .filter((q) => q.contextIds.includes(c.id) && !load.has(q.id))
          .map((q) => q.id);
        return { ids, crop: c.crop!, img: ids[0] ? embeddedPng(sc, ids[0], c.crop!.id) : null };
      });
    const hit = [...shared, ...own].find((x) => x.ids.length > 0 && x.img && dropTableRow(x.img));
    if (hit) {
      take('table', hit.ids);
      for (const id of hit.ids)
        addHtml(id, (h) => mapCrop(h, hit.crop.id, (img) => ({ img: dropTableRow(img)! })));
    }
  }
  // výřez z jiné otázky: oblast výřezu zadání se zamění za oblast z jiné otázky téže strany
  {
    const stems = questions
      .filter((q) => !load.has(q.id))
      .map((q) => ({ q, c: q.crops.find((x) => x.role === 'stem') }))
      .filter((x) => x.c);
    outer: for (const a of stems)
      for (const b of stems) {
        if (a.q.id === b.q.id || a.c!.page !== b.c!.page) continue;
        if (Math.abs(a.c!.region.y0 - b.c!.region.y0) < 30) continue;
        take('neighbour', [a.q.id]);
        regionEdits.push((m) => {
          const t = m.questions.find((x) => x.id === a.q.id)!.crops.find((x) => x.id === a.c!.id)!;
          t.region = { ...b.c!.region };
        });
        break outer;
      }
  }
  return {
    picks,
    html,
    manifest: (m) => {
      const copy = structuredClone(m);
      for (const edit of regionEdits) edit(copy);
      return copy;
    },
  };
}

const CROP_FAULT_CHECKS: Record<string, string[]> = {
  fraction: ['figure-cut'],
  frame: ['figure-cut', 'leak-style'],
  letter: ['leak-figure'],
  scale: ['crop-scale', 'leak-style'],
  exponent: ['crop-content'],
  table: ['crop-content'],
  neighbour: ['figure-neighbour'],
};

function describeCropFaults(file: string, testId: string, label: string, optional: string[] = []) {
  describe.skipIf(!existsSync(resolve('docs', file)) || !hasTool)(
    'kontrola výřezů: záměrné chyby (' + label + ')',
    () => {
      let sc: Scenario;
      let plan: CropFaults;
      let mutated: VerifyReport;
      beforeAll(async () => {
        sc = await prepare(file, testId);
        plan = planCropFaults(sc);
        mutated = await verifyTest({
          pdfPath: sc.pdf,
          testId: sc.testId,
          workRoot: sc.root,
          mutateHtml: (id, h) => (plan.html.get(id) ?? []).reduce((acc, fn) => fn(acc), h),
          mutateManifest: plan.manifest,
        });
      }, 900_000);
      afterAll(async () => {
        if (sc) await rm(sc.root, { recursive: true, force: true });
      });

      it('základní průchod nemá FAIL', () => {
        expect(sc.baseline.summary.fail).toBe(0);
        expect(sc.baseline.summary.pass).toBeGreaterThanOrEqual(60);
      });

      for (const [name, checks] of Object.entries(CROP_FAULT_CHECKS))
        it('záměrná chyba „' + name + '“ je nalezena a otázka je FAIL', (ctx) => {
          const ids = plan.picks[name];
          if (!ids && optional.includes(name)) return ctx.skip();
          expect(ids, 'v datech nebyla nalezena vhodná otázka pro „' + name + '“').toBeDefined();
          for (const id of ids!) {
            const q = mutated.questions.find((x) => x.id === id)!;
            const seen = JSON.stringify(q.findings.map((f) => f.check));
            expect(q.status, id + ' ' + seen).toBe('FAIL');
            expect(
              q.findings.some((f) => checks.includes(f.check)),
              id + ' ' + seen,
            ).toBe(true);
          }
        });

      it('ostatní otázky zůstávají beze změny', () => {
        const touched = new Set(Object.values(plan.picks).flat());
        const base = new Map(sc.baseline.questions.map((q) => [q.id, q.status]));
        for (const q of mutated.questions)
          if (!touched.has(q.id)) expect(q.status, q.id).toBe(base.get(q.id));
      });
    },
  );
}

describeCropFaults('OSP_2026-05_kveten_A.pdf', 'osp-2026-05-kveten-a', 'květen 2026 A');
describeCropFaults('OSP_2025-05_kveten_A.pdf', 'osp-2025-05-kveten-a', 'květen 2025 A', ['table']);

/* ------------------------------------------------------------------ */
/* Instrukce analytického oddílu: chybí-li u některé otázky 34–66, je to FAIL (všech 9 PDF) */
/* ------------------------------------------------------------------ */

const ALL_PDFS = existsSync(resolve('docs'))
  ? readdirSync(resolve('docs')).filter((f) => /^OSP_.*\.pdf$/.test(f))
  : [];
const idOf = (file: string) =>
  file
    .replace(/^OSP_/, 'osp-')
    .replace(/\.pdf$/, '')
    .replace(/_/g, '-')
    .toLowerCase();

describe.skipIf(ALL_PDFS.length === 0 || !hasTool)(
  'instrukce analytického oddílu je v obrázku každé otázky 34–66',
  () => {
    for (const file of ALL_PDFS) {
      describe(file, () => {
        let sc: Scenario;
        let sectionCtx: string;
        let victims: number[] = [];
        let mutated: VerifyReport;
        beforeAll(async () => {
          sc = await prepare(file, idOf(file), false);
          const ctx = sc.manifest.contexts.filter(
            (c) => c.kind === 'instruction' && c.scope === 'section',
          );
          if (ctx.length !== 1) throw new Error('V manifestu není právě jedna instrukce oddílu.');
          sectionCtx = ctx[0]!.id;
          victims = [34, 35, 50, 66];
          const ids = new Map(
            sc.manifest.questions
              .filter((q) => victims.includes(q.number))
              .map((q) => [q.id, q.number] as const),
          );
          mutated = await verifyTest({
            pdfPath: sc.pdf,
            testId: sc.testId,
            workRoot: sc.root,
            mutateHtml: (id, h) =>
              ids.has(id)
                ? h.replace(
                    new RegExp(
                      `<div class="context" data-ctx="${sectionCtx}">[\\s\\S]*?</div>\\n?`,
                    ),
                    '',
                  )
                : h,
          });
        }, 900_000);
        afterAll(async () => {
          if (sc) await rm(sc.root, { recursive: true, force: true });
        });

        it('instrukce oddílu platí právě pro otázky 34–66', () => {
          const numbers = sc.manifest.questions
            .filter((q) => q.contextIds.includes(sectionCtx))
            .map((q) => q.number);
          // Nepřevedená otázka (stav „missing“, výřez se nepoužije) nemá obrázek ani instrukci, ale ve zprávě
          // musí být REVIEW. Převedená otázka bez instrukce tímto neprojde.
          const review = sc.manifest.questions
            .filter(
              (q) =>
                q.status === 'missing' &&
                !q.contextIds.includes(sectionCtx) &&
                mutated.questions.some((r) => r.number === q.number && r.status === 'REVIEW'),
            )
            .map((q) => q.number);
          expect([...numbers, ...review].sort((a, b) => a - b)).toEqual(
            Array.from({ length: 33 }, (_, i) => i + 34),
          );
        });

        it('bez instrukce v obrázku otázky 34, 35, 50 a 66 je FAIL', () => {
          for (const n of victims) {
            const q = mutated.questions.find((x) => x.number === n)!;
            const seen = JSON.stringify(q.findings.map((f) => f.check));
            expect(q.status, `otázka ${n} ${seen}`).toBe('FAIL');
            expect(
              q.findings.some((f) => f.check === 'section-instruction'),
              `otázka ${n} ${seen}`,
            ).toBe(true);
          }
        });
      });
    }
  },
);

/* ------------------------------------------------------------------ */
/* Instrukce z jiného oddílu se nesmí objevit u otázky analytického oddílu (všech 9 PDF) */
/* ------------------------------------------------------------------ */

describe.skipIf(ALL_PDFS.length === 0 || !hasTool)(
  'skupinová instrukce z jiného oddílu u otázky 34 je FAIL',
  () => {
    for (const file of ALL_PDFS) {
      describe(file, () => {
        let sc: Scenario;
        let leaked: string | null = null;
        let base: VerifyReport;
        let mutated: VerifyReport;
        beforeAll(async () => {
          sc = await prepare(file, idOf(file), false);
          const section = sc.manifest.contexts.find(
            (c) => c.kind === 'instruction' && c.scope === 'section',
          )!;
          // Skupinová instrukce, která platí jen pro otázky před analytickým oddílem (slovní úlohy).
          const other = sc.manifest.contexts.find(
            (c) =>
              c.kind === 'instruction' &&
              c.scope !== 'section' &&
              sc.manifest.questions.some((q) => q.contextIds.includes(c.id)) &&
              sc.manifest.questions
                .filter((q) => q.contextIds.includes(c.id))
                .every((q) => q.number < 34),
          );
          base = await verifyTest({ pdfPath: sc.pdf, testId: sc.testId, workRoot: sc.root });
          if (!other) return;
          leaked = other.id;
          const holder = sc.manifest.questions.find((q) => q.contextIds.includes(other.id))!;
          const div = new RegExp(
            `<div class="context" data-ctx="${other.id}">[\\s\\S]*?</div>\\n?`,
          );
          const sectionDiv = new RegExp(
            `<div class="context" data-ctx="${section.id}">[\\s\\S]*?</div>\\n?`,
          );
          const leakedHtml = div.exec(sc.html.get(holder.id)!)![0];
          const q34 = sc.manifest.questions.find((q) => q.number === 34)!;
          mutated = await verifyTest({
            pdfPath: sc.pdf,
            testId: sc.testId,
            workRoot: sc.root,
            mutateManifest: (m) => {
              const copy = structuredClone(m);
              const q = copy.questions.find((x) => x.id === q34.id)!;
              q.contextIds = [
                section.id,
                other.id,
                ...q.contextIds.filter((i) => i !== section.id),
              ];
              return copy;
            },
            mutateHtml: (id, h) =>
              id === q34.id ? h.replace(sectionDiv, (m) => m + leakedHtml) : h,
          });
        }, 900_000);
        afterAll(async () => {
          if (sc) await rm(sc.root, { recursive: true, force: true });
        });

        it('bez záměrné chyby otázky 34–39 nemají cizí instrukci (žádný FAIL na kontextech)', () => {
          const bad = base.questions
            .filter((q) => q.number >= 34 && q.number <= 39)
            .filter((q) => q.findings.some((f) => f.check === 'context-assignment'));
          expect(bad.map((q) => q.number)).toEqual([]);
        });

        it('instrukce z jiného oddílu u otázky 34 je FAIL (kontexty neodpovídají zdroji)', (ctx) => {
          if (!leaked) return ctx.skip();
          const q = mutated.questions.find((x) => x.number === 34)!;
          const seen = JSON.stringify(q.findings.map((f) => f.check));
          expect(q.status, seen).toBe('FAIL');
          expect(
            q.findings.some((f) => f.check === 'context-assignment'),
            seen,
          ).toBe(true);
        });
      });
    }
  },
);

/* ------------------------------------------------------------------ */
/* Výrazy kreslené znovu z dat PDF (tučný výraz u některé možnosti)     */
/* ------------------------------------------------------------------ */

describe.skipIf(!existsSync(resolve('docs', 'OSP_2026-04_duben_A.pdf')) || !hasTool)(
  'výrazy kreslené znovu z dat PDF: záměrné chyby (duben 2026 A)',
  () => {
    let sc: Scenario;
    let qid: string;
    let mutated: VerifyReport;
    const faultOf = (m: Manifest, qId: string) =>
      m.questions.find((q) => q.id === qId)!.crops.filter((c) => c.redraw);
    beforeAll(async () => {
      sc = await prepare('OSP_2026-04_duben_A.pdf', 'osp-2026-04-duben-a');
      const q = sc.manifest.questions.find((x) => x.crops.filter((c) => c.redraw).length >= 4);
      if (!q) throw new Error('V datech není otázka s přeslikovanými možnostmi.');
      qid = q.id;
      mutated = await verifyTest({
        pdfPath: sc.pdf,
        testId: sc.testId,
        workRoot: sc.root,
        mutateManifest: (m) => {
          const copy = structuredClone(m);
          const [c0, c1, c2, c3] = faultOf(copy, qid);
          // kurzíva jiná než ve zdroji
          c0!.redraw!.runs[0]!.italic = !c0!.redraw!.runs[0]!.italic;
          // čára navíc (zbytek rámečku nebo zlomek, který ve zdroji není)
          const rx = c1!.redraw!.runs;
          c1!.redraw!.rules.push({
            orientation: 'h',
            at: rx[0]!.y + 12,
            from: Math.min(...rx.map((r) => r.x)),
            to: Math.max(...rx.map((r) => r.x + r.w)),
            t: 0.6,
          });
          // jiná poloha znaků
          for (const r of c2!.redraw!.runs) r.x += 6;
          // jiný znak
          const r3 = c3!.redraw!.runs[0]!;
          r3.str =
            (/\d/u.test(r3.str[0]!) ? String((Number(r3.str[0]) + 1) % 10) : 'x') + r3.str.slice(1);
          return copy;
        },
      });
    }, 900_000);
    afterAll(async () => {
      if (sc) await rm(sc.root, { recursive: true, force: true });
    });

    it('základní průchod: otázka s přeslikovanými možnostmi je PASS a všechny možnosti jsou přeslikované', () => {
      const q = sc.baseline.questions.find((x) => x.id === qid)!;
      expect(q.status, JSON.stringify(q.findings.map((f) => f.check))).toBe('PASS');
      const opts = sc.manifest.questions
        .find((x) => x.id === qid)!
        .crops.filter((c) => c.role === 'option');
      expect(opts.every((c) => c.redraw)).toBe(true);
      expect(sc.baseline.summary.fail).toBe(0);
    });

    for (const [name, check] of [
      ['jiná kurzíva', 'redraw-italic'],
      ['čára navíc', 'redraw-rule'],
      ['jiná poloha znaků', 'redraw-layout'],
      ['jiný znak', 'redraw-chars'],
    ] as const)
      it(`záměrná chyba „${name}“ je nalezena (${check})`, () => {
        const q = mutated.questions.find((x) => x.id === qid)!;
        const seen = JSON.stringify(q.findings.map((f) => f.check));
        expect(q.status, seen).toBe('FAIL');
        expect(
          q.findings.some((f) => f.check === check),
          seen,
        ).toBe(true);
      });

    it('nálezy nepojmenují písmeno možnosti', () => {
      const q = mutated.questions.find((x) => x.id === qid)!;
      for (const f of q.findings) expect(f.message).not.toMatch(/možnost\p{L}* [A-H]\b/u);
    });
  },
);

/* ------------------------------------------------------------------ */
/* Nakreslená čára výrazu (absolutní hodnota) musí být i v obrázku */
/* ------------------------------------------------------------------ */

/** Smaže z obrázku první svislou čáru delší než `minLen` px (včetně sousedního sloupce). */
function eraseFirstTallBar(img: Img, minLen: number): Img | null {
  const out = cloneImg(img);
  for (let x = 0; x < img.width; x++) {
    let run = 0;
    let best = 0;
    let end = 0;
    for (let y = 0; y < img.height; y++) {
      if (img.data[y * img.width + x]! < 140) {
        run++;
        if (run > best) {
          best = run;
          end = y;
        }
      } else run = 0;
    }
    if (best < minLen) continue;
    for (const xx of [x - 1, x, x + 1])
      if (xx >= 0 && xx < img.width)
        for (let y = end - best; y <= end + 1 && y < img.height; y++)
          out.data[y * img.width + xx] = 255;
    return out;
  }
  return null;
}

describe.skipIf(!hasTool)('absolutní hodnota v zadání: chybějící čára v obrázku je FAIL', () => {
  for (const file of ['OSP_2025-05_kveten_A.pdf', 'OSP_2025-05_kveten_B.pdf']) {
    describe.skipIf(!existsSync(resolve('docs', file)))(file, () => {
      let sc: Scenario;
      let qid = '';
      let cropId = '';
      let mutated: VerifyReport;
      beforeAll(async () => {
        sc = await prepare(file, idOf(file));
        const q = sc.manifest.questions.find((x) => x.number === 44)!;
        qid = q.id;
        // zadání s výrazem „x + |y| = 10“: výřez s dvojicí nakreslených svislých čar
        const c = q.crops.find(
          (x) => x.role === 'stem' && eraseFirstTallBar(embeddedPng(sc, q.id, x.id)!, 24) !== null,
        )!;
        cropId = c.id;
        mutated = await verifyTest({
          pdfPath: sc.pdf,
          testId: sc.testId,
          workRoot: sc.root,
          mutateHtml: (id, h) =>
            id === qid ? mapCrop(h, cropId, (img) => ({ img: eraseFirstTallBar(img, 24)! })) : h,
        });
      }, 900_000);
      afterAll(async () => {
        if (sc) await rm(sc.root, { recursive: true, force: true });
      });

      it('č. 44 se převede a základní kontrola je PASS', () => {
        const q = sc.baseline.questions.find((x) => x.id === qid)!;
        expect(q.status, JSON.stringify(q.findings)).toBe('PASS');
      });

      it('zadání obsahuje dvě nakreslené svislé čáry', () => {
        const img = embeddedPng(sc, qid, cropId)!;
        const once = eraseFirstTallBar(img, 24)!;
        expect(eraseFirstTallBar(once, 24), 'po smazání jedné čáry má zůstat ještě jedna').not.toBe(
          null,
        );
      });

      it('bez jedné čáry absolutní hodnoty je FAIL s nálezem o chybějící čáře', () => {
        const q = mutated.questions.find((x) => x.id === qid)!;
        const seen = JSON.stringify(q.findings.map((f) => f.check));
        expect(q.status, seen).toBe('FAIL');
        expect(
          q.findings.some((f) => f.check === 'figure-line'),
          seen,
        ).toBe(true);
      });
    });
  }
});

/* ------------------------------------------------------------------ */
/* Začátky odstavců: odrážky, „Tvrzení (n)“ a zkrácené řádky slité do jednoho odstavce */
/* ------------------------------------------------------------------ */

describe.skipIf(!hasTool)('začátek odstavce z PDF musí být začátkem odstavce v obrázku', () => {
  const CASES: Array<[string, number[]]> = [
    ['OSP_2025-01_leden.pdf', [49, 60, 66]],
    ['OSP_2026-03_brezen_B.pdf', [21]],
    ['OSP_2026-04_duben_A.pdf', [42, 48]],
    ['OSP_2026-05_kveten_A.pdf', [30, 49]],
    ['OSP_2025-04_duben_A.pdf', [30]],
  ];
  /** Další záměrné chyby v témže průchodu: číslo otázky, úprava HTML a nález. */
  const EXTRA: Record<string, Array<[number, (h: string) => string, string]>> = {
    'OSP_2026-04_duben_A.pdf': [
      // Obyčejná mezera místo nezlomitelné: číslo se na konci řádku rozdělí.
      [51, (h) => h.replace(/(\d)\u00a0(\d{3})/g, '$1 $2'), 'number-split'],
      [9, (h) => h.replace(/<p class="heading"[^>]*>synonymum<\/p>/, 'synonymum'), 'choice-label'],
    ],
    'OSP_2025-04_duben_A.pdf': [
      [17, (h) => h.replace(' ledovcích je', '</p><p class="stem">ledovcích je'), 'numbered-item'],
      [8, (h) => h.replace(/<p class="heading"[^>]*>antonymum<\/p>/, 'antonymum'), 'choice-label'],
    ],
  };
  for (const [file, victims] of CASES) {
    const extra = EXTRA[file] ?? [];
    describe.skipIf(!existsSync(resolve('docs', file)))(file, () => {
      let sc: Scenario;
      let mutated: VerifyReport;
      beforeAll(async () => {
        sc = await prepare(file, idOf(file), extra.length > 0);
        const ids = new Set(
          sc.manifest.questions.filter((q) => victims.includes(q.number)).map((q) => q.id),
        );
        mutated = await verifyTest({
          pdfPath: sc.pdf,
          testId: sc.testId,
          workRoot: sc.root,
          // všechny odstavce otázky se slijí do jednoho
          mutateHtml: (id, h) =>
            ids.has(id)
              ? h.replace(/<\/p>(?:<\/div>)?\s*(?:<div class="stem-part">)?<p[^>]*>/g, ' ')
              : (extra.find(([n]) => id === `q-${String(n).padStart(2, '0')}`)?.[1](h) ?? h),
        });
      }, 900_000);
      afterAll(async () => {
        if (sc) await rm(sc.root, { recursive: true, force: true });
      });

      it('slité odstavce jsou FAIL s nálezem „paragraph-start“', () => {
        for (const n of victims) {
          const q = mutated.questions.find((x) => x.number === n)!;
          const seen = JSON.stringify(q.findings.map((f) => f.check));
          expect(q.status, `otázka ${n} ${seen}`).toBe('FAIL');
          expect(
            q.findings.some((f) => f.check === 'paragraph-start'),
            `otázka ${n} ${seen}`,
          ).toBe(true);
        }
      });

      for (const [n, , check] of extra)
        it(`záměrná chyba u č. ${n} je FAIL s nálezem „${check}“, bez ní je otázka PASS`, () => {
          expect(sc.baseline.questions.find((x) => x.number === n)!.status).toBe('PASS');
          const q = mutated.questions.find((x) => x.number === n)!;
          expect(q.status).toBe('FAIL');
          expect(q.findings.map((f) => f.check)).toContain(check);
        });

      it('ostatní otázky testu nemají nález o slitých odstavcích', () => {
        for (const q of mutated.questions)
          if (!victims.includes(q.number))
            expect(
              q.findings.filter((f) => f.check === 'paragraph-start'),
              `otázka ${q.number}`,
            ).toEqual([]);
      });
    });
  }
});

/* ------------------------------------------------------------------ */
/* Slovo rozdělené jen odstupem (bez znaku mezery) nesmí mít v obrázku mezeru */
/* ------------------------------------------------------------------ */

describe('návěští výběru a číslovaná tvrzení proti PDF (čisté)', () => {
  const line = (text: string, x0: number): PLine => ({
    x0,
    x1: 200,
    y0: 100,
    y1: 111.5,
    base: 111.5,
    text,
    words: [],
  });

  it('„synonymum“ na vlastním řádku musí být vlastní odstavec', () => {
    const pdf = [line('Věta s výrazem.', 31), line('synonymum', 31)];
    expect(checkChoiceLabels(pdf, ['Větasvýrazem.', 'synonymum'], 't')).toEqual([]);
    expect(checkChoiceLabels(pdf, ['Větasvýrazem.synonymum'], 't')[0]).toMatchObject({
      check: 'choice-label',
      level: 'FAIL',
    });
  });

  it('pokračovací řádek tvrzení nesmí začínat odstavec; nový řádek u okraje smí', () => {
    const pdf = [line('1. První tvrzení', 37), line('pokračuje zde.', 45), line('Nový text', 31)];
    expect(checkNumberedItems(pdf, ['1.Prvnítvrzenípokračujezde.', 'Novýtext'], 't')).toEqual([]);
    const f = checkNumberedItems(pdf, ['1.Prvnítvrzení', 'pokračujezde.', 'Novýtext'], 't');
    expect(f.map((x) => x.check)).toEqual(['numbered-item']);
  });
});

describe('kontrola mezery uvnitř slova (čisté)', () => {
  const word = (text: string, x0: number, x1: number) => ({ text, x0, x1, y0: 100, y1: 111.5 });
  const lineOf = (...words: ReturnType<typeof word>[]): PLine => ({
    x0: words[0]!.x0,
    x1: words[words.length - 1]!.x1,
    y0: 100,
    y1: 111.5,
    base: 111.5,
    text: words.map((w) => w.text).join(' '),
    words,
  });
  // Velikost písma 10 b (výška slova 11,5 b): odstup 1,4 b je 0,14, běžná mezera 2,5 b je 0,25.
  const tight = lineOf(word('Něk', 100, 120), word('teré', 121.4, 140), word('úlohy', 142.5, 165));

  it('dvojice slov s odstupem menším než mezera se najde, běžná mezera ne', () => {
    const found = tightBreaks([tight]);
    expect(found.map((b) => `${b.before}|${b.after}`)).toEqual(['Něk|teré']);
    expect(found[0]!.gapEm).toBeCloseTo(0.14, 2);
  });

  it('mezera v obrázku mezi takovými slovy je FAIL „space-split“', () => {
    const f = checkSpaceSplits(
      tightBreaks([tight]),
      ['Každá úloha. Něk teré úlohy také.'],
      'Kontext',
    );
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ check: 'space-split', level: 'FAIL' });
  });

  it('slovo bez mezery v obrázku je v pořádku', () => {
    expect(
      checkSpaceSplits(tightBreaks([tight]), ['Každá úloha. Některé úlohy také.'], 'Kontext'),
    ).toEqual([]);
  });

  it('mezera stlačená zarovnáním do bloku (≈0,19 velikosti písma) není chyba', () => {
    const squeezed = lineOf(word('tři', 100, 110), word('hvězdičky', 111.9, 150));
    expect(tightBreaks([squeezed])).toEqual([]);
  });

  it('jednotlivá písmena (proměnné ve vzorci) a velký odstup se nehlásí', () => {
    const formula = lineOf(word('x', 100, 106), word('y', 107, 113), word('Slovo', 120, 150));
    expect(tightBreaks([formula])).toEqual([]);
  });
});

describe.skipIf(!hasTool || !existsSync(resolve('docs', 'OSP_2026-05_kveten_A.pdf')))(
  'mezera uvnitř slova v obrázku (květen 2026 A, „Některé“)',
  () => {
    let sc: Scenario;
    let mutated: VerifyReport;
    const hit = new Set<number>();
    beforeAll(async () => {
      sc = await prepare('OSP_2026-05_kveten_A.pdf', 'osp-2026-05-kveten-a', false);
      const numberOf = new Map(sc.manifest.questions.map((q) => [q.id, q.number]));
      mutated = await verifyTest({
        pdfPath: sc.pdf,
        testId: sc.testId,
        workRoot: sc.root,
        // do slova se vrátí mezera, která v PDF není
        mutateHtml: (id, h) => {
          if (!h.includes('Některé')) return h;
          hit.add(numberOf.get(id)!);
          return h.replaceAll('Některé', 'Něk teré');
        },
      });
    }, 900_000);
    afterAll(async () => {
      if (sc) await rm(sc.root, { recursive: true, force: true });
    });

    it('otázky s instrukcí „Některé“ jsou po vložení mezery FAIL s nálezem „space-split“', () => {
      expect([...hit].sort((a, b) => a - b)).toEqual([46, 47, 48, 49]);
      for (const n of hit) {
        const q = mutated.questions.find((x) => x.number === n)!;
        const seen = JSON.stringify(q.findings.map((f) => f.check));
        expect(q.status, `otázka ${n} ${seen}`).toBe('FAIL');
        expect(
          q.findings.some((f) => f.check === 'space-split'),
          `otázka ${n} ${seen}`,
        ).toBe(true);
      }
    });

    it('ostatní otázky nemají nález o mezeře uvnitř slova', () => {
      for (const q of mutated.questions)
        if (!hit.has(q.number))
          expect(
            q.findings.filter((f) => f.check === 'space-split'),
            `otázka ${q.number}`,
          ).toEqual([]);
    });
  },
);

describe.skipIf(!existsSync(resolve('docs', 'OSP_2025-01_leden.pdf')) || !hasTool)(
  'chybějící společný text: leden 2025 bez opravy zdroje',
  () => {
    let report: VerifyReport;
    let root: string;
    beforeAll(async () => {
      root = await mkdtemp(join(tmpdir(), 'osp-shared-'));
      const pdfPath = resolve('docs', 'OSP_2025-01_leden.pdf');
      const testId = 'osp-2025-01-leden';
      const meta = { title: 't', source: 's', date: null, dateLabel: null, variant: null };
      await bridgeTest({ pdfPath, testId, workRoot: root, meta, corrections: [] });
      report = await verifyTest({ pdfPath, testId, workRoot: root, corrections: [] });
    }, 600_000);
    afterAll(() => rm(root, { recursive: true, force: true }));

    it('jedinou REVIEW je úloha 39', () => {
      const review = report.questions.filter((q) => q.status === 'REVIEW');
      expect(review.map((q) => q.number)).toEqual([39]);
      expect(review[0]!.findings.map((f) => f.check)).toContain('shared-text');
      expect(report.summary).toMatchObject({ pass: 65, fail: 0 });
    });
  },
);
