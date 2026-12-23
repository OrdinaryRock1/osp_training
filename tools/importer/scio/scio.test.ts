// @vitest-environment node
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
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
  fromSymbolPrivateUse,
  type FilledShape,
  type LayoutDocument,
  type StrokedSegment,
  type TextRun,
} from './layout';
import { ANALYTIC_INSTRUCTION_BODY, isAnalyticInstructionText } from './instructionText';
import { checkCover, contentReviewHtml, keyReviewHtml, testIdFromFileName } from './run';
import { analyzeStructure, findFrames } from './structure';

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

const docsDir = resolve('docs');
const pdfs = existsSync(docsDir)
  ? readdirSync(docsDir)
      .filter((f) => /^OSP_.*\.pdf$/.test(f))
      .sort()
  : [];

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
