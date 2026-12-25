// @vitest-environment node
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import {
  buildClean,
  buildDraft,
  inlineHtml,
  questionHtml,
  scioCleanSchema,
  withContentStatus,
} from './outputs';
import { charSpans } from './charSpans';
import {
  extractLayout,
  fakeSpaceItems,
  fromSymbolPrivateUse,
  type FilledShape,
  type LayoutDocument,
  type StrokedSegment,
  type TextRun,
} from './layout';
import { ANALYTIC_INSTRUCTION_BODY, isAnalyticInstructionText } from './instructionText';
import { noteSkip } from '../skipNotice';
import { checkCover, contentReviewHtml, keyReviewHtml, testIdFromFileName } from './run';
import { analyzeStructure, buildLines, findFrames, splitParagraphs, type Line } from './structure';

/* ------------------------------------------------------------------ */
/* Syntetické rozvržení (NE oficiální obsah): jen tvar stránky SCIO.    */
/* ------------------------------------------------------------------ */

const run = (str: string, x: number, y: number, o: Partial<TextRun> = {}): TextRun => ({
  str,
  x,
  y,
  w: str.length * 5,
  size: 11.5,
  font: 'TimesNewRomanPSMT',
  bold: false,
  italic: false,
  symbol: false,
  ...o,
});
const fill = (x0: number, y0: number, x1: number, y1: number, color = '#000000'): FilledShape => ({
  box: { x0, y0, x1, y1 },
  color,
  rect: true,
});
/** Čtyři tenké obdélníky (jako ve Wordu) tvořící rámeček. */
const frame = (x0: number, y0: number, x1: number, y1: number): FilledShape[] => [
  fill(x0, y1 - 0.5, x1, y1),
  fill(x0, y0, x1, y0 + 0.5),
  fill(x0, y0, x0 + 0.5, y1),
  fill(x1 - 0.5, y0, x1, y1),
];

interface SyntheticOptions {
  bold?: number[];
  framed?: number;
  partialBold?: number;
  italicStem?: boolean;
  twoGroups?: boolean;
  /** Podtržené slovo v zadání, za kterým následuje tečka (tečka podtržená být nesmí). */
  underlineWord?: boolean;
  italicOption?: boolean;
}

function syntheticLayout(o: SyntheticOptions = {}): LayoutDocument {
  const labels = ['A', 'B', 'C', 'D'];
  const runs: TextRun[] = [
    run('verbální oddíl', 253, 788),
    o.underlineWord
      ? run('věta náklonnost.', 31, 685)
      : run('Syntetické zadání', 31, 685, { italic: !!o.italicStem }),
  ];
  const baseY = 658;
  labels.forEach((label, i) => {
    const y = baseY - i * 12;
    runs.push(run(`(${label})`, 31.2, y, { bold: true, font: 'TimesNewRomanPS-BoldMT' }));
    const isBold = o.bold?.includes(i) ?? false;
    runs.push(
      run(`možnost ${label.toLowerCase()}`, 49, y, {
        bold: isBold,
        italic: !!o.italicOption && i === 0,
      }),
    );
    if (o.partialBold === i) runs.push(run(' dodatek', 120, y, { bold: true }));
  });
  if (o.twoGroups) {
    runs.push(run('antonymum', 31, baseY - 4 * 12 - 8));
    ['E', 'F'].forEach((label, i) => {
      const y = baseY - 4 * 12 - 28 - i * 12;
      runs.push(run(`(${label})`, 31.2, y, { bold: true }));
      runs.push(run(`jiná ${label.toLowerCase()}`, 49, y));
    });
  }
  runs.push(run('© test', 31, 20));
  const fills: FilledShape[] = [
    fill(25.7, 772, 569.6, 824.5), // záhlaví
    fill(297.3, 300, 298, 725), // dělicí čára sloupců
    fill(29.7, 700, 286.4, 713, '#7e7e7e'), // hlavička otázky
    ...(o.framed !== undefined
      ? frame(25.3, baseY - o.framed * 12 - 3, 290.8, baseY - o.framed * 12 + 10)
      : []),
  ];
  runs.push(run('1.', 31, 703, { bold: true }));
  const strokes: StrokedSegment[] = [];
  if (o.underlineWord) {
    // Čára je přesně pod slovem „náklonnost“ (bez tečky), jako ve Wordu.
    const spans = charSpans('věta náklonnost.', 31, 16 * 5, 11.5);
    strokes.push({
      x0: spans[5]!.x0,
      x1: spans[14]!.x1,
      y0: 683.5,
      y1: 683.5,
      width: 0.5,
      dashed: false,
    });
  }
  return {
    source: { fileName: 'syntetic.pdf', sha256: 'x', pages: 1 },
    info: { title: null, producer: null, creator: null, created: null },
    pages: [{ page: 1, width: 595, height: 842, runs, fills, strokes, images: [] }],
  };
}

const pipeline = (o: SyntheticOptions = {}) => {
  const structure = analyzeStructure(syntheticLayout(o));
  const source = { fileName: 'syntetic.pdf', sha256: 'x', pages: 1 };
  const clean = buildClean(structure, source, 'synthetic-test');
  const draft = withContentStatus(
    buildDraft(
      structure,
      { fileName: 'syntetic.pdf', sha256: 'x' },
      'synthetic-test',
      new Date('2026-01-01'),
    ),
    clean,
  );
  return { structure, clean, draft };
};

describe('rozbor stránky (syntetické rozvržení)', () => {
  it('najde otázku, zadání a skupinu A–D', () => {
    const { clean } = pipeline({ bold: [1] });
    const q = clean.questions[0]!;
    expect(q.status).toBe('reconstructed');
    expect(q.content?.stem[0]?.[0]?.text).toBe('Syntetické zadání');
    expect(q.content?.groups).toHaveLength(1);
    expect(q.content?.groups[0]?.options.map((x) => x.label)).toEqual(['A', 'B', 'C', 'D']);
    expect(q.content?.groups[0]?.options[1]?.text).toBe('možnost b');
  });

  it('právě jedna tučná možnost = kandidát; jinak nejisté (nikdy se nehádá)', () => {
    const one = pipeline({ bold: [2] }).draft.questions[0]!.groups[0]!;
    expect(one.state).toBe('candidate');
    expect(one.candidate).toBe('C');
    expect(one.marks).toEqual([{ label: 'C', signals: ['bold'] }]);

    const none = pipeline({ bold: [] }).draft.questions[0]!.groups[0]!;
    expect(none).toMatchObject({ state: 'uncertain', candidate: null });
    expect(none.note).toMatch(/žádná označená/);

    const many = pipeline({ bold: [0, 3] }).draft.questions[0]!.groups[0]!;
    expect(many).toMatchObject({ state: 'uncertain', candidate: null });
    expect(many.note).toMatch(/více možností/);

    const mixed = pipeline({ bold: [1], partialBold: 2 }).draft.questions[0]!.groups[0]!;
    expect(mixed).toMatchObject({ state: 'uncertain', candidate: null });
    expect(mixed.note).toMatch(/částečně tučná/);
  });

  it('rámeček kolem jedné možnosti je samostatný signál (správná odpověď bez tučného písma)', () => {
    const { draft, clean } = pipeline({ framed: 1 });
    const g = draft.questions[0]!.groups[0]!;
    expect(g).toMatchObject({ state: 'candidate', candidate: 'B' });
    expect(g.marks).toEqual([{ label: 'B', signals: ['frame'] }]);
    // Rámeček sám obsah nezmění ani neznemožní rekonstrukci.
    expect(clean.questions[0]?.status).toBe('reconstructed');
  });

  it('úplný rámeček rozhodne, i když je táž možnost jen částečně tučná; jinde tučné = nejisté', () => {
    const same = pipeline({ framed: 2, partialBold: 2 }).draft.questions[0]!.groups[0]!;
    expect(same).toMatchObject({ state: 'candidate', candidate: 'C', note: null });
    expect(same.marks).toEqual([{ label: 'C', signals: ['frame'] }]);
    const other = pipeline({ framed: 2, partialBold: 1 }).draft.questions[0]!.groups[0]!;
    expect(other).toMatchObject({ state: 'uncertain', candidate: null });
    // Bez rámečku částečně tučná možnost dál nic neznamená.
    const alone = pipeline({ partialBold: 2 }).draft.questions[0]!.groups[0]!;
    expect(alone).toMatchObject({ state: 'uncertain', candidate: null });
  });

  it('konflikt tučného písma a rámečku na různých možnostech = nejisté', () => {
    const g = pipeline({ bold: [0], framed: 2 }).draft.questions[0]!.groups[0]!;
    expect(g).toMatchObject({ state: 'uncertain', candidate: null });
  });

  it('dvě skupiny možností (A–D, E–F) se rozdělí podle nadpisu', () => {
    const { clean, draft } = pipeline({ bold: [0], twoGroups: true });
    const groups = clean.questions[0]!.content!.groups;
    expect(groups.map((g) => g.options.map((x) => x.label).join(''))).toEqual(['ABCD', 'EF']);
    expect(groups[1]?.heading?.[0]?.text).toBe('antonymum');
    expect(draft.questions[0]?.groups).toHaveLength(2);
    // Druhá skupina nemá žádnou označenou možnost → nejistá, první je kandidát.
    expect(draft.questions[0]?.groups.map((g) => g.state)).toEqual(['candidate', 'uncertain']);
  });

  it('kurzíva v zadání se zachová jako <i> a otázka zůstane rekonstruovaná', () => {
    const { clean } = pipeline({ bold: [0], italicStem: true });
    const q = clean.questions[0]!;
    expect(q.status).toBe('reconstructed');
    expect(q.content?.stem[0]?.[0]).toMatchObject({ text: 'Syntetické zadání', italic: true });
    expect(questionHtml(q.content!)).toContain('<i>Syntetické zadání</i>');
  });

  it('kurzíva v textové možnosti se zachová jako <i>; žádný důvod k ručnímu přepisu', () => {
    const { clean } = pipeline({ bold: [1], italicOption: true });
    const q = clean.questions[0]!;
    expect(q.status).toBe('reconstructed');
    expect(q.reasons).not.toContain('option-italic');
    const { structure } = pipeline({ bold: [1], italicOption: true });
    const first = structure.questions[0]!.clean.groups[0]!.options[0]!;
    expect(inlineHtml(first.inlines)).toContain('<i>');
  });

  it('podtržení se řídí polohou čáry po znacích: tečka za podtrženým slovem podtržená není', () => {
    const { clean } = pipeline({ bold: [0], underlineWord: true });
    const stem = clean.questions[0]!.content!.stem[0]!;
    const underlined = stem.filter((p) => p.underline).map((p) => p.text);
    expect(underlined).toEqual(['náklonnost']);
    expect(stem.map((p) => p.text).join('')).toBe('věta náklonnost.');
    expect(questionHtml(clean.questions[0]!.content!)).toContain('<u>náklonnost</u>.');
  });

  it('findFrames najde uzavřený obdélník a ne otevřené čáry', () => {
    const rules = frame(10, 10, 100, 40).map((f) => ({
      orientation: f.box.x1 - f.box.x0 < 2 ? ('v' as const) : ('h' as const),
      at: f.box.x1 - f.box.x0 < 2 ? (f.box.x0 + f.box.x1) / 2 : (f.box.y0 + f.box.y1) / 2,
      from: f.box.x1 - f.box.x0 < 2 ? f.box.y0 : f.box.x0,
      to: f.box.x1 - f.box.x0 < 2 ? f.box.y1 : f.box.x1,
    }));
    expect(findFrames(rules)).toHaveLength(1);
    expect(findFrames(rules.slice(0, 3))).toHaveLength(0);
  });
});

describe('označení odpovědi rámečkem (syntetické výrazy na dvou řádcích)', () => {
  /** Možnost i má návěští na y = 640 − 40·i a dva řádky výrazu: na účaří a 14 bodů pod ním. */
  const rowY = (i: number) => 640 - 40 * i;
  const layout = (extra: FilledShape[], bold: number | null = null): LayoutDocument => {
    const doc = syntheticLayout();
    const page = doc.pages[0]!;
    page.runs = page.runs.filter((r) => r.y > 680 || r.y < 100);
    ['A', 'B', 'C', 'D'].forEach((label, i) => {
      page.runs.push(
        run(`(${label})`, 31.2, rowY(i), { bold: true }),
        run('x = 1 + 2', 52, rowY(i), { bold: bold === i }),
        run('y = 3', 52, rowY(i) - 14, { bold: bold === i }),
      );
    });
    page.fills.push(...extra);
    return doc;
  };
  const group = (extra: FilledShape[], bold: number | null = null) =>
    buildDraft(
      analyzeStructure(layout(extra, bold)),
      { fileName: 'syntetic.pdf', sha256: 'x' },
      'synthetic-test',
      new Date('2026-01-01'),
    ).questions[0]!.groups[0]!;
  const upper = (i: number, x1 = 102) => frame(48, rowY(i) - 3, x1, rowY(i) + 11);
  const lower = (i: number, x1 = 82) => frame(48, rowY(i) - 17.5, x1, rowY(i) - 3.5);
  const fraction = (i: number) => fill(52, rowY(i) - 2, 80, rowY(i) - 1.5);

  it('jeden rámeček přes celou šířku sloupce', () => {
    const g = group(frame(25.3, rowY(1) - 18, 290.8, rowY(1) + 11));
    expect(g).toMatchObject({ state: 'candidate', candidate: 'B' });
    expect(g.marks).toEqual([{ label: 'B', signals: ['frame'] }]);
  });

  it('těsný rámeček kolem výrazu, návěští je vně', () => {
    expect(group(frame(48, rowY(2) - 18, 102, rowY(2) + 11)).candidate).toBe('C');
  });

  it('dva navazující rámečky různé šířky jsou jedno označení', () => {
    for (const i of [0, 3]) {
      const g = group([...upper(i), ...lower(i)]);
      expect(g).toMatchObject({ state: 'candidate', candidate: 'ABCD'[i] });
      expect(g.marks).toHaveLength(1);
    }
    // Širší může být i dolní řádek.
    expect(group([...upper(1, 101), ...lower(1, 140)]).candidate).toBe('B');
  });

  it('společná hrana nakreslená jen jednou (v šířce širšího rámečku)', () => {
    const y = rowY(1);
    const shared = [
      fill(48, y + 10.5, 102, y + 11), // horní hrana
      fill(48, y - 3.5, 102, y - 3), // společná hrana
      fill(48, y - 18, 82, y - 17.5), // dolní hrana
      fill(48, y - 18, 48.5, y + 11), // levá hrana přes oba řádky
      fill(101.5, y - 3.5, 102, y + 11),
      fill(81.5, y - 18, 82, y - 3),
    ];
    expect(group(shared).candidate).toBe('B');
  });

  it('zlomková čára ani pruh s číslem otázky označení nejsou', () => {
    const none = group([0, 1, 2, 3].map(fraction));
    expect(none).toMatchObject({ state: 'uncertain', candidate: null, marks: [] });
    // Zlomky u ostatních možností označení nezmění.
    const g = group([...[0, 1, 2, 3].map(fraction), ...upper(2), ...lower(2)]);
    expect(g.candidate).toBe('C');
  });

  it('tabulka v zadání označení není', () => {
    expect(group([...frame(40, 662, 90, 678), ...frame(90, 662, 140, 678)]).marks).toEqual([]);
  });

  it('rámeček jen kolem části možnosti nebo přes víc možností = nejisté', () => {
    const note = 'Rámeček neuzavírá právě jednu možnost.';
    const partial = { state: 'uncertain', candidate: null, note };
    expect(group(upper(1))).toMatchObject(partial); // druhý řádek zůstal vně
    expect(group(frame(48, rowY(1) - 18, 75, rowY(1) + 11))).toMatchObject(partial); // uříznutý řádek
    expect(group(frame(25.3, rowY(2) - 18, 290.8, rowY(1) + 11))).toMatchObject(partial);
    // Nejasný rámeček zneplatní i jinak jednoznačné tučné písmo.
    expect(group(upper(1), 3)).toMatchObject(partial);
    // Dvě označené možnosti.
    const two = group([...upper(0), ...lower(0), ...upper(2), ...lower(2)]);
    expect(two).toMatchObject({ state: 'uncertain', candidate: null });
  });
});

describe('oddělení čisté části od klíče (ochrana proti úniku)', () => {
  it('čistý výstup a HTML jsou shodné pro různé označení odpovědi', () => {
    const a = pipeline({ bold: [0] });
    const b = pipeline({ bold: [3] });
    const c = pipeline({ framed: 2 });
    expect(a.clean).toEqual(b.clean);
    expect(a.clean).toEqual(c.clean);
    const html = (p: ReturnType<typeof pipeline>) => questionHtml(p.clean.questions[0]!.content!);
    expect(html(a)).toBe(html(b));
    expect(html(a)).toBe(html(c));
    // Draft se naopak liší: je to jediné místo, kde označení smí být.
    expect(a.draft.questions[0]?.groups[0]?.candidate).not.toBe(
      b.draft.questions[0]?.groups[0]?.candidate,
    );
  });

  it('čisté schéma odmítne pole o tučnosti, rámečku nebo odpovědi', () => {
    const { clean } = pipeline({ bold: [1] });
    const withField = (patch: (q: any) => void) => {
      const copy: any = structuredClone(clean);
      patch(copy.questions[0]);
      return scioCleanSchema.safeParse(copy).success;
    };
    expect(withField(() => {})).toBe(true);
    expect(withField((q) => (q.signals = {}))).toBe(false);
    expect(withField((q) => (q.correct = 'B'))).toBe(false);
    expect(withField((q) => (q.content.groups[0].options[0].bold = true))).toBe(false);
    expect(withField((q) => (q.content.groups[0].options[0].framed = true))).toBe(false);
  });

  it('HTML otázky: možnosti mají shodnou třídu a váhu 400, bez zvýraznění', () => {
    const { clean } = pipeline({ bold: [2] });
    const html = questionHtml(clean.questions[0]!.content!);
    expect(html).not.toMatch(/<(strong|b|em|mark)[\s>]/i);
    const optionStyles = [...html.matchAll(/<li class="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(optionStyles)).toEqual(new Set(['option']));
    expect(html).toMatch(/\.option, \.option \* \{ font-weight: 400/);
  });

  it('sestava obsahu neprozrazuje kandidáty, sestava klíče ano a je tak označená', () => {
    const { clean, draft } = pipeline({ bold: [2] });
    const content = contentReviewHtml(clean);
    const key = keyReviewHtml(draft);
    // Úvodní upozornění sestavy záměrně o kandidátech mluví; data pod ním nesmí nic obsahovat.
    const body = content.replace(/<div class="banner">[\s\S]*?<\/div>/, '');
    expect(body).not.toMatch(/kandidát|NEJISTÉ|bold|frame|signál/i);
    expect(content).toMatch(/Neobsahuje žádné kandidáty/);
    expect(key).toMatch(/prozrazuje správné odpovědi/);
    expect(key).toMatch(/C:bold/);
  });

  it('clean.json nikde neobsahuje klíče „signals“, „bold“, „framed“ ani „candidate“', () => {
    const text = JSON.stringify(pipeline({ bold: [1], twoGroups: true }).clean);
    expect(text).not.toMatch(/"(signals|bold|framed|candidate|marks)"/);
  });
});

describe('instrukce analytického oddílu bez nadpisu', () => {
  const body = ANALYTIC_INSTRUCTION_BODY;
  it('shodný text se pozná s nadpisem i bez něj, jiný text ne', () => {
    expect(isAnalyticInstructionText(body)).toBe(true);
    expect(isAnalyticInstructionText('INSTRUKCE PRO ANALYTICKÝ ODDÍL: ' + body)).toBe(true);
    expect(isAnalyticInstructionText(body.replace('kalkulačky', 'počítače'))).toBe(false);
    expect(isAnalyticInstructionText(body.slice(0, body.length - 20))).toBe(false);
    expect(isAnalyticInstructionText('Vyřešte následující slovní úlohy.')).toBe(false);
  });
});

describe('pomocné funkce', () => {
  it('znaky ze symbolového písma se převádějí na Unicode', () => {
    expect(fromSymbolPrivateUse('\uf0b7 položka')).toBe('• položka');
    expect(fromSymbolPrivateUse('x \uf0b9 y')).toBe('x ≠ y');
    expect(fromSymbolPrivateUse('běžný text')).toBe('běžný text');
  });

  it('id testu z názvu souboru', () => {
    expect(testIdFromFileName('OSP_2026-03_brezen_A.pdf')).toBe('osp-2026-03-brezen-a');
    expect(testIdFromFileName('OSP_2025-01_leden.pdf')).toBe('osp-2025-01-leden');
  });

  it('kontrola titulní strany: shoda, neshoda i nečitelný název', () => {
    const structureWith = (lines: string[]) => ({
      ...analyzeStructure(syntheticLayout()),
      cover: { lines, fields: {} },
    });
    expect(
      checkCover('OSP_2026-03_brezen_A.pdf', structureWith(['OSP A', 'Březen', '2026'])).status,
    ).toBe('match');
    expect(
      checkCover('OSP_2026-03_brezen_A.pdf', structureWith(['OSP B', 'Březen', '2026'])).status,
    ).toBe('mismatch');
    expect(
      checkCover('OSP_2026-03_brezen_A.pdf', structureWith(['OSP A', 'Duben', '2026'])).status,
    ).toBe('mismatch');
    expect(checkCover('OSP_2026-03_brezen_A.pdf', structureWith(['Počet úloh: 66'])).status).toBe(
      'not-verifiable',
    );
  });
});

/* ------------------------------------------------------------------ */
/* Skutečná PDF v docs/ (nejsou v repozitáři; bez nich se test přeskočí) */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Mezery, které pdf.js doplnilo bez znaku mezery v PDF                */
/* ------------------------------------------------------------------ */

/** Operátory vykreslení textu: jeden operátor = pole znaků (a posunů mezi nimi). */
const showText = (...parts: Array<string | number>[]) => ({
  fnArray: parts.map(() => OPS.showText),
  argsArray: parts.map((glyphs) => [
    glyphs.map((g) => (typeof g === 'number' ? g : { unicode: g })),
  ]),
});

describe('mezery vložené pdf.js bez znaku mezery v PDF', () => {
  it('mezera mezi dvěma operátory, která v obsahu PDF není, se pozná a odebere', () => {
    // „Něk“ a „teré“ jsou dva operátory (odstup), pdf.js mezi ně vložilo položku s mezerou.
    const ops = showText(['N', 'ě', 'k'], ['t', 'e', 'r', 'é']);
    expect(fakeSpaceItems(['Něk', ' ', 'teré'], ops)).toEqual(new Set([1]));
  });

  it('znak mezery, který v obsahu PDF je, se ponechá', () => {
    expect(
      fakeSpaceItems(['Něk', ' ', 'teré'], showText(['N', 'ě', 'k'], [' '], ['t', 'e', 'r', 'é'])),
    ).toEqual(new Set());
    // Mezera uvnitř řetězce (běžná slova) i na jeho konci.
    expect(
      fakeSpaceItems(
        ['to je ', 'věta'],
        showText(['t', 'o', ' ', 'j', 'e', ' '], ['v', 'ě', 't', 'a']),
      ),
    ).toEqual(new Set());
  });

  it('text, který nejde přiřadit k obsahu PDF, nic neodebírá', () => {
    expect(fakeSpaceItems(['Něk', ' ', 'teré'], showText(['N', 'ě', 'k'], ['x', 'y']))).toBeNull();
  });
});

const docsDir = resolve('docs');
const pdfs = existsSync(docsDir)
  ? readdirSync(docsDir)
      .filter((f) => /^OSP_.*\.pdf$/.test(f))
      .sort()
  : [];

noteSkip(
  pdfs.length === 0,
  'zdrojová PDF (docs/OSP_*.pdf) nejsou v gitu, proto se přeskočí testy nad skutečnými SCIO PDF.',
);

describe.skipIf(pdfs.length === 0)('skutečná SCIO PDF v docs/', () => {
  for (const file of pdfs) {
    it(`${file}: 66 otázek, souvislé číslování, úplná čistá část a oddělený draft`, async () => {
      const layout = await extractLayout(
        new Uint8Array(readFileSync(resolve(docsDir, file))),
        file,
      );
      const structure = analyzeStructure(layout);
      const id = testIdFromFileName(file);
      const source = { fileName: file, sha256: layout.source.sha256, pages: layout.source.pages };
      const clean = buildClean(structure, source, id);
      const draft = withContentStatus(
        buildDraft(structure, { fileName: file, sha256: source.sha256 }, id, new Date()),
        clean,
      );

      expect(layout.source.pages).toBe(20);
      expect(structure.problems).toEqual([]);
      expect(clean.questions.map((q) => q.number)).toEqual(
        Array.from({ length: 66 }, (_, i) => i + 1),
      );
      expect(checkCover(file, structure).status).not.toBe('mismatch');

      // Každá otázka je buď rekonstruovaná (s obsahem), nebo ruční (bez obsahu).
      for (const q of clean.questions) {
        if (q.status === 'reconstructed') expect(q.content).not.toBeNull();
        else expect(q.content).toBeNull();
        expect(q.reasons.every((r) => typeof r === 'string')).toBe(true);
      }
      // Čistá část nikdy nenese informaci o označení odpovědí.
      expect(JSON.stringify(clean)).not.toMatch(/"(signals|bold|framed|candidate|marks)"/);
      // Draft: každá skupina je kandidát nebo nejistá s důvodem; nikdy nic „ověřeného“.
      for (const q of draft.questions)
        for (const g of q.groups) {
          if (g.state === 'candidate') expect(g.candidate).not.toBeNull();
          else expect(g.note).not.toBeNull();
          expect(g.marks.length <= 1 || g.state === 'uncertain').toBe(true);
        }
      expect(JSON.stringify(draft)).not.toMatch(/"verified"/);
    }, 60_000);
  }

  for (const file of pdfs) {
    it(`${file}: slova rozdělená jen odstupem (bez znaku mezery v PDF) se nespojují mezerou`, async () => {
      const layout = await extractLayout(
        new Uint8Array(readFileSync(resolve(docsDir, file))),
        file,
      );
      // Každé písmeno obsahu PDF se přiřadí k operátoru vykreslení; jinak by se nic neodebíralo.
      expect(layout.pages.filter((p) => p.spaceAlignment !== 'ok').map((p) => p.page)).toEqual([]);
      const wordish = (before: string, after: string) =>
        /\p{L}$/u.test(before) && /^\p{L}/u.test(after) && (before.length > 1 || after.length > 1);
      const tight = layout.pages.flatMap((p) =>
        (p.spaceBreaks ?? [])
          .filter((b) => b.gapEm < 0.18 && wordish(b.before, b.after))
          .map((b) => `${b.before}|${b.after}`),
      );
      // Jediné takové místo v devíti PDF: „Něk“ + „teré“ (instrukce k č. 46–49, květen 2026 A).
      expect(tight).toEqual(file === 'OSP_2026-05_kveten_A.pdf' ? ['formace. Něk|teré'] : []);
      if (file === 'OSP_2026-05_kveten_A.pdf') {
        const text = layout.pages.flatMap((p) => buildLines(p.runs).map((l) => l.text)).join('\n');
        expect(text).toContain('Některé');
        expect(text).not.toMatch(/Něk\s+teré/);
      }
    }, 60_000);
  }

  for (const file of pdfs) {
    it(`${file}: skupiny možností, rozsah instrukcí a nadpisy sloupců (regrese)`, async () => {
      const layout = await extractLayout(
        new Uint8Array(readFileSync(resolve(docsDir, file))),
        file,
      );
      const structure = analyzeStructure(layout);
      const source = { fileName: file, sha256: layout.source.sha256, pages: layout.source.pages };
      const clean = buildClean(structure, source, testIdFromFileName(file));
      // Znaky ze symbolového písma (odrážky aj.) se převádějí na Unicode; zůstat smějí jen dílce
      // velkých závorek vzorců (matematické otázky se přepisují ručně a kontrola chybějících
      // glyfů by je v obrázku nahlásila).
      const leftovers = layout.pages.flatMap((p) => p.runs.map((r) => r.str)).join('');
      expect(leftovers).not.toMatch(/[\uf020-\uf0e5\uf0e9-\uf0f5\uf0f9-\uf0ff]/);
      const groupsOf = (n: number) => structure.questions.find((q) => q.number === n)!.clean.groups;

      // Skupiny možností: 63 otázek A–D, otázky 7–9 mají dvě skupiny (A–D a E–H); nic navíc.
      const counts = structure.questions.map((q) => q.clean.groups.length);
      expect(counts.reduce((a, b) => a + b, 0)).toBe(69);
      expect(
        structure.questions.filter((q) => q.clean.groups.length === 2).map((q) => q.number),
      ).toEqual([7, 8, 9]);
      expect(Math.max(...counts)).toBe(2);
      for (const n of [7, 8, 9])
        expect(groupsOf(n).map((g) => g.options.map((o) => o.label).join(''))).toEqual([
          'ABCD',
          'EFGH',
        ]);

      // Instrukce analytického oddílu platí pro celý oddíl (otázky 34–66), v pořadí oddíl → skupina →
      // text. V lednu 2025 stojí bez nadpisu; shodný text na začátku oddílu je instrukce oddílu.
      const sectionCtx = clean.contexts.filter((c) => c.scope === 'section');
      expect(sectionCtx).toHaveLength(1);
      const id = sectionCtx[0]!.id;
      const withText = sectionCtx[0]!
        .paragraphs!.map((p) => p.map((i) => i.text).join(''))
        .join(' ');
      expect(isAnalyticInstructionText(withText)).toBe(true);
      const firstAnalytic = clean.questions.find((q) => q.contextIds.includes(id))!.number;
      expect(firstAnalytic).toBe(34);
      for (const q of clean.questions.filter((x) => x.number >= firstAnalytic))
        expect(q.contextIds[0], `otázka ${q.number}`).toBe(id);
      expect(clean.questions.some((q) => q.reasons.includes('instruction-scope-uncertain'))).toBe(
        false,
      );

      // Nadpisy „vlevo“ a „vpravo“ patří ke všem porovnávacím úlohám 40–45.
      const headings = clean.contexts.filter((c) => c.role === 'column-headings');
      expect(headings.length).toBeGreaterThanOrEqual(1);
      for (const n of [40, 41, 42, 43, 44, 45]) {
        const q = clean.questions.find((x) => x.number === n)!;
        expect(
          q.contextIds.some((id) => headings.some((h) => h.id === id)),
          `otázka ${n}`,
        ).toBe(true);
      }
    }, 60_000);
  }
});

/* ------------------------------------------------------------------ */
/* Začátky odstavců (syntetické řádky)                                  */
/* ------------------------------------------------------------------ */

describe('splitParagraphs: začátky odstavců z PDF', () => {
  /** Řádek o šířce `w` b začínající na `x0` (5 b na znak). */
  const line = (text: string, y: number, x0: number, w: number): Line => ({
    y,
    x0,
    x1: x0 + w,
    size: 10,
    text,
    runs: [run(text, x0, y, { size: 10, w })],
  });
  const texts = (ps: Line[][]) => ps.map((p) => p.map((l) => l.text).join(' '));

  it('každá odrážka začíná nový odstavec, i když řádky na sobě těsně navazují', () => {
    const ps = splitParagraphs([
      line('Víme, že:', 700, 30, 250),
      line('• Petra sedí v zadní řadě.', 688, 30, 250),
      line('• Filip sedí přímo za Evou.', 676, 30, 250),
      line('• Dan sedí v lavici s dívkou.', 664, 30, 250),
    ]);
    expect(texts(ps)).toEqual([
      'Víme, že:',
      '• Petra sedí v zadní řadě.',
      '• Filip sedí přímo za Evou.',
      '• Dan sedí v lavici s dívkou.',
    ]);
  });

  it('„Tvrzení (1)“ a „Tvrzení (2)“ začínají nový odstavec', () => {
    const ps = splitParagraphs([
      line('Je číslo x prvočíslo?', 700, 30, 250),
      line('Tvrzení (1) Číslo x není dělitelné dvěma.', 688, 38, 240),
      line('Tvrzení (2) Číslo x není dělitelné třemi.', 676, 38, 230),
    ]);
    expect(ps).toHaveLength(3);
  });

  it('očíslované položky „1)“ a „2)“ začínají nový odstavec', () => {
    const ps = splitParagraphs([
      line('Které z tvrzení vyplývá z textu?', 700, 30, 250),
      line('1) První položka seznamu je dlouhá.', 688, 30, 250),
      line('2) Druhá položka seznamu je také dlouhá.', 676, 30, 250),
    ]);
    expect(ps).toHaveLength(3);
  });

  it('běžné zalomení řádku uvnitř odstavce nový odstavec netvoří', () => {
    // lícované řádky sahají k pravému okraji; poslední je kratší, ale je poslední
    const ps = splitParagraphs([
      line('Toto je delší odstavec, který se zalomí na třech', 700, 30, 250),
      line('řádcích, protože se slova nevejdou na jeden řádek a', 688, 30, 250),
      line('pokračují dál.', 676, 30, 70),
    ]);
    expect(ps).toHaveLength(1);
  });

  it('zalomení, které je způsobeno tím, že se slovo nevešlo, nový odstavec netvoří (zarovnání vlevo)', () => {
    // první řádek končí 12 b před nejdelším řádkem, další slovo má 70 b a nevejde se
    const ps = splitParagraphs([
      line('Zarovnáno vlevo, řádek končí dříve než druhý a', 700, 30, 238),
      line('nevyhovující slovo se přenese na další řádek celé.', 688, 30, 250),
    ]);
    expect(ps).toHaveLength(1);
  });

  it('dva vycentrované řádky, z nichž první je krátký: druhý začíná nový odstavec', () => {
    const ps = splitParagraphs([
      line('Čísla x a y jsou kladná.', 700, 110, 120),
      line('70 % z x má stejnou hodnotu jako 35 % z y', 688, 60, 220),
    ]);
    expect(ps).toHaveLength(2);
  });

  it('tři vycentrované řádky jednoho odstavce se nedělí', () => {
    const ps = splitParagraphs([
      line('Jako symetrické číslo označme každé číslo, které nekončí', 700, 30, 250),
      line('nulou a čteno zprava doleva má stejnou hodnotu jako', 688, 40, 230),
      line('při čtení zleva doprava.', 676, 90, 130),
    ]);
    expect(ps).toHaveLength(1);
  });
});

describe('mezera mezi tisíci', () => {
  it('je nezlomitelná jen uvnitř čísla', () => {
    const html = (text: string) => inlineHtml([{ text } as never]);
    expect(html('celkem 1 100 diváků')).toBe('celkem 1\u00a0100 diváků');
    expect(html('částku 3 000 Kč, 12 500 000')).toBe('částku 3\u00a0000 Kč, 12\u00a0500\u00a0000');
    for (const same of ['50 kg jablek', 'v roce 2019 300 lidí', '1 1000', '20 10 5', '0,5 100'])
      expect(html(same)).toBe(same);
  });
});

describe('splitParagraphs: návěští výběru', () => {
  const line = (text: string, y: number): Line => ({
    text,
    y,
    x0: 31,
    x1: 31 + text.length * 5,
    size: 10,
    runs: [run(text, 31, y)],
  });
  it('„synonymum“ a „antonymum“ na vlastním řádku je vlastní odstavec i po jediné větě', () => {
    for (const word of ['synonymum', 'antonymum'])
      expect(
        splitParagraphs([line('Věta s podtrženým výrazem.', 464), line(word, 446)]),
      ).toHaveLength(2);
    expect(
      splitParagraphs([
        line('Najděte k výrazu z této věty jeho', 464),
        line('synonymum v nabídce.', 452),
      ]),
    ).toHaveLength(1);
  });
});

describe('splitParagraphs: větší mezera mezi řádky (mezera za odstavcem)', () => {
  const ln = (text: string, y: number): Line => ({
    y,
    x0: 30,
    x1: 280,
    size: 10,
    text,
    runs: [run(text, 30, y, { size: 10, w: 250 })],
  });
  it('mezera o ≈2,5 b větší než řádkování začíná nový odstavec i u plného řádku', () => {
    const ps = splitParagraphs([
      ln('První odstavec má plné řádky až k pravému okraji sloupce', 700),
      ln('a pokračuje druhým plným řádkem až k pravému okraji.', 688.5),
      ln('Druhý odstavec začíná po větší mezeře, ne po zkráceném řádku', 674),
      ln('a také pokračuje plnými řádky až k pravému okraji sloupce.', 662.5),
      ln('Třetí odstavec je oddělen stejně jako druhý od prvního.', 648),
    ]);
    expect(ps.map((p) => p.length)).toEqual([2, 2, 1]);
  });
  it('kolísání řádkování o necelý bod odstavec netvoří', () => {
    const ps = splitParagraphs([
      ln('Řádek jedna je plný a sahá až k pravému okraji sloupce', 700),
      ln('řádek dva je plný a sahá až k pravému okraji sloupce a', 688.2),
      ln('řádek tři je plný a sahá až k pravému okraji sloupce,', 676.1),
      ln('řádek čtyři je plný a sahá až k pravému okraji sloupce.', 663.8),
    ]);
    expect(ps).toHaveLength(1);
  });
});
