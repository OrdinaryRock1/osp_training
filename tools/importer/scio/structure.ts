import { charSpans } from './charSpans';
import { SOURCE_CORRECTIONS, type SourceCorrection } from './sourceCorrections';
import { isAnalyticInstructionText } from './instructionText';
import type {
  Box,
  FilledShape,
  LayoutDocument,
  LayoutPage,
  StrokedSegment,
  TextRun,
} from './layout';

/**
 * Strukturální analýza rozvržení oficiálního SCIO PDF (dvousloupcová sazba z Wordu):
 * stránky → pásma se dvěma sloupci → otázky (šedá hlavička s číslem) → zadání a možnosti.
 *
 * Výstup je záměrně rozdělen na `clean` (obsah, který smí do aplikace) a `signals`
 * (formátování, které prozrazuje správnou odpověď: tučné písmo a rámečky u možností).
 * Signály nikdy neprocházejí do čisté části.
 */

// ---------- konstanty a pomocné typy ----------

const GREY_HEADER = 0x7e;
const GREY_INSTRUCTION = 0xd9;
/** Šedá s tolerancí (jiná tisková úprava téhož vzoru používá např. #7f7f7f). */
const isGrey = (hex: string, level: number) => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return false;
  const [r, g, b] = [m[1]!, m[2]!, m[3]!].map((x) => parseInt(x, 16)) as [number, number, number];
  return Math.abs(r - g) <= 2 && Math.abs(g - b) <= 2 && Math.abs(r - level) <= 3;
};
const DIVIDER_X = [290, 305] as const;
const LEFT_COLUMN = { x0: 20, x1: 296 };
const RIGHT_COLUMN = { x0: 299, x1: 580 };
const FOOTER_Y = 45;
const LINE_TOLERANCE = 2.2;

export interface Inline {
  text: string;
  strong?: true;
  underline?: true;
  /** Skutečná kurzíva písma (proměnné, názvy); nikdy ne označení odpovědi. */
  italic?: true;
}
export type Paragraph = Inline[];

export interface Line {
  y: number;
  x0: number;
  x1: number;
  size: number;
  runs: TextRun[];
  text: string;
}

export type ReviewReason =
  | 'has-image'
  | 'has-graphic'
  | 'has-table'
  | 'math-symbol'
  | 'option-italic'
  | 'baseline-shift'
  | 'option-labels-unexpected'
  | 'option-text-empty'
  | 'stem-empty'
  | 'line-hyphenation'
  | 'option-underline'
  | 'shared-context-graphic'
  | 'shared-context-table'
  | 'number-sequence'
  | 'two-option-groups'
  | 'text-coverage'
  | 'text-order'
  | 'unassigned-graphic'
  | 'unassigned-text'
  | 'indentation'
  | 'instruction-scope-uncertain';

export type BoldState = 'all' | 'none' | 'mixed';

export interface OptionSignal {
  label: string;
  bold: BoldState;
  /** Obsahuje rámeček kolem právě této možnosti. */
  framed: boolean;
  /** Rámeček zasahuje možnost, ale neuzavírá právě ji (jen část řádků nebo víc možností). */
  frameUnclear: boolean;
}

export interface CleanOption {
  label: string;
  text: string;
  /** Text možnosti s kurzívou (název, proměnná); tučné písmo se u možností nikdy nepřebírá. */
  inlines: Paragraph;
}
export interface CleanGroup {
  heading: Paragraph | null;
  options: CleanOption[];
}

export interface ParsedQuestion {
  number: number;
  page: number;
  column: 'left' | 'right' | 'full';
  box: Box;
  clean: {
    stem: Paragraph[];
    groups: CleanGroup[];
  };
  /** SPOILER: formátování, které označuje správnou odpověď. Jen pro kandidáta klíče. */
  signals: { groups: OptionSignal[][] };
  /** Důvody, proč otázku nelze automaticky rekonstruovat. Žádný se netýká klíče. */
  reasons: ReviewReason[];
  /** Totéž bez důvodů převzatých z kontextů (ty se řeší výřezem kontextu, ne otázky). */
  ownReasons: ReviewReason[];
  /** Kontextové bloky (instrukce, zdrojový text), které se k otázce vztahují. */
  contextIds: string[];
}

export interface ContextBlock {
  id: string;
  kind: 'instruction' | 'stimulus' | 'text' | 'boundary' | 'page-text';
  page: number;
  paragraphs: Paragraph[];
  appliesTo: number[];
  /** Jak byl rozsah určen: výslovně z textu („K ÚLOHÁM 27 AŽ 29“), pořadím, nebo odhadem. */
  appliesToSource: 'explicit-range' | 'sequence' | 'inferred';
  reasons: ReviewReason[];
  /** Horní okraj na stránce (osa y nahoru); slouží k přiřazení instrukce otázkám pod ní. */
  top: number;
  /** Oblast textu kontextu na stránce (pro nezávislou kontrolu proti textu zdroje). */
  area: Box;
  /** Oblast včetně grafiky pod textem (grafy, tabulky). */
  graphicArea?: Box;
  /**
   * Dosah instrukce: `section` = nadpis „INSTRUKCE PRO … ODDÍL“, platí od výskytu do konce oddílu;
   * `group` = platí do další instrukce skupiny.
   */
  scope?: 'section' | 'group';
  /** Nadpisy sloupců porovnávacích úloh („vlevo“ / „vpravo“). */
  role?: 'column-headings';
}

export interface PageSummary {
  page: number;
  kind: 'cover' | 'test' | 'other';
  sectionCode: string | null;
  sectionName: string | null;
  questionNumbers: number[];
}

export interface CoverFacts {
  lines: string[];
  fields: Record<string, string>;
}

export interface Structure {
  pages: PageSummary[];
  cover: CoverFacts | null;
  questions: ParsedQuestion[];
  contexts: ContextBlock[];
  problems: string[];
}

// ---------- geometrie ----------

const inside = (b: Box, x: number, y: number, pad = 0) =>
  x >= b.x0 - pad && x <= b.x1 + pad && y >= b.y0 - pad && y <= b.y1 + pad;
const center = (r: TextRun) => ({ x: r.x + r.w / 2, y: r.y });
const widthOf = (b: Box) => b.x1 - b.x0;
const heightOf = (b: Box) => b.y1 - b.y0;

export function runsIn(runs: TextRun[], area: Box, pad = 1): TextRun[] {
  return runs.filter((r) => {
    const c = center(r);
    return inside(area, c.x, r.y + r.size * 0.25, pad);
  });
}

// ---------- řádky a text ----------

export function buildLines(runs: TextRun[]): Line[] {
  const sorted = [...runs].sort((a, b) => b.y - a.y || a.x - b.x);
  const groups: TextRun[][] = [];
  for (const run of sorted) {
    const last = groups[groups.length - 1];
    if (last && Math.abs(last[0]!.y - run.y) <= LINE_TOLERANCE) last.push(run);
    else groups.push([run]);
  }
  return groups.map((g) => {
    const row = [...g].sort((a, b) => a.x - b.x);
    return {
      y: row[0]!.y,
      x0: Math.min(...row.map((r) => r.x)),
      x1: Math.max(...row.map((r) => r.x + r.w)),
      size: Math.max(...row.map((r) => r.size)),
      runs: row,
      text: joinRuns(row),
    };
  });
}

function needsSpace(prev: TextRun, next: TextRun, text: string): boolean {
  if (text.endsWith(' ') || next.str.startsWith(' ')) return false;
  return next.x - (prev.x + prev.w) > 0.18 * Math.max(prev.size, next.size);
}

export function joinRuns(row: TextRun[]): string {
  let text = '';
  let prev: TextRun | null = null;
  for (const run of row) {
    if (prev && needsSpace(prev, run, text)) text += ' ';
    text += run.str;
    prev = run;
  }
  return text.replace(/\s+/g, ' ').trim();
}

/** Mezery u okrajů zvýrazněných úseků patří vedle nich, ne dovnitř. */
function normalizeInlines(parts: Inline[]): Inline[] {
  const out: Inline[] = [];
  const push = (part: Inline) => {
    const last = out[out.length - 1];
    if (
      last &&
      !!last.strong === !!part.strong &&
      !!last.underline === !!part.underline &&
      !!last.italic === !!part.italic
    )
      last.text += part.text;
    else out.push({ ...part });
  };
  for (const part of parts) {
    if (part.strong || part.underline || part.italic) {
      const lead = /^\s+/.exec(part.text)?.[0] ?? '';
      const trail = /\s+$/.exec(part.text)?.[0] ?? '';
      const core = part.text.trim();
      if (lead) push({ text: lead });
      if (core) push({ ...part, text: core });
      if (trail) push({ text: trail });
    } else push(part);
  }
  const result = out.map((p) => ({ ...p, text: p.text.replace(/\s+/g, ' ') }));
  if (result[0]) result[0].text = result[0].text.replace(/^\s+/, '');
  const last = result[result.length - 1];
  if (last) last.text = last.text.replace(/\s+$/, '');
  return result.filter((p) => p.text !== '');
}

/** Relativní šířky znaků (Times New Roman, 1000 = em); jen k rozdělení šířky běhu mezi znaky. */
/**
 * Rozdělí běh na úseky podle toho, zda leží nad vodorovnou čárou podtržení. Rozhoduje poloha
 * každého znaku (odhad z šířky běhu), takže tečka za podtrženým slovem podtržená není.
 */
function underlineSegments(
  run: TextRun,
  underlines: StrokedSegment[],
): Array<{ text: string; underlined: boolean }> {
  const candidates = underlines.filter((u) => run.y - 3.6 <= u.y0 && u.y0 <= run.y + 0.6);
  if (candidates.length === 0 || run.str.length === 0)
    return [{ text: run.str, underlined: false }];
  const spans = charSpans(run.str, run.x, run.w, run.size);
  const out: Array<{ text: string; underlined: boolean }> = [];
  for (const span of spans) {
    const mid = (span.x0 + span.x1) / 2;
    const underlined =
      span.ch.trim() !== '' &&
      candidates.some(
        (u) => mid >= Math.min(u.x0, u.x1) - 0.2 && mid <= Math.max(u.x0, u.x1) + 0.2,
      );
    const last = out[out.length - 1];
    if (last && last.underlined === underlined) last.text += span.ch;
    else out.push({ text: span.ch, underlined });
  }
  return out;
}

export function inlinesFor(
  lines: Line[],
  underlines: StrokedSegment[],
  allowStrong: boolean,
): Paragraph {
  const parts: Inline[] = [];
  let prevEndsWithSpace = true;
  lines.forEach((line, index) => {
    // Složené slovo rozdělené ve spojovníku má spojovník na konci řádku i na začátku dalšího
    // („kulturně-“ / „-sociálním“); ve slově je jen jeden.
    const before = lines[index - 1]?.text ?? '';
    const splitCompound = /\p{L}-$/u.test(before) && /^-\p{L}/u.test(line.text);
    if (index > 0 && splitCompound) {
      const last = parts[parts.length - 1]!;
      last.text = last.text.replace(/-\s*$/u, '');
    } else if (index > 0 && !prevEndsWithSpace) parts.push({ text: ' ' });
    let prev: TextRun | null = null;
    let text = '';
    for (const run of line.runs) {
      const gap = prev && needsSpace(prev, run, text);
      if (gap) parts.push({ text: ' ' });
      for (const seg of underlineSegments(run, underlines)) {
        const inline: Inline = { text: seg.text };
        if (allowStrong && run.bold && seg.text.trim() !== '') inline.strong = true;
        if (run.italic && !run.symbol && seg.text.trim() !== '') inline.italic = true;
        if (seg.underlined && seg.text.trim() !== '') inline.underline = true;
        parts.push(inline);
      }
      text += run.str;
      prev = run;
    }
    prevEndsWithSpace = /\s$/.test(text);
  });
  return normalizeInlines(parts);
}

/**
 * Odsazení řádků: pokud řádky začínají na různých místech (odsazené odstavce, seznamy),
 * nelze z mezer spolehlivě poznat strukturu odstavců, proto takový obsah jde k ruční kontrole.
 */
export function hasVaryingIndent(lines: Line[]): boolean {
  if (lines.length < 2) return false;
  // Krátké řádky (nadpisy na střed, poslední řádky odstavců) se neposuzují.
  const widest = Math.max(...lines.map((l) => l.x1 - l.x0));
  const full = lines.filter((l) => l.x1 - l.x0 >= 0.5 * widest);
  if (full.length < 2) return false;
  const xs = full.map((l) => l.x0);
  return Math.max(...xs) - Math.min(...xs) > 4;
}

/**
 * Řádek, který začíná odrážkou („•“), „Tvrzení (1)“, „(1)“ nebo „1)“, je začátek odstavce: každá odrážka
 * a každé tvrzení je v PDF na novém řádku.
 */
export const PARAGRAPH_MARKER = /^\s*(?:[•·▪■◦●○‣⁃]|Tvrzení\s*\(\d+\)|\(\d{1,2}\)|\d{1,2}\)\s)/u;

/**
 * Řádek, na kterém stojí jen „synonymum“ nebo „antonymum“, je návěští výběru a je vždy samostatný.
 * U zadání z jediného řádku ho nejde poznat podle mezery (není s čím ji porovnat).
 */
export const CHOICE_LABEL_LINE = /^\s*(?:synonymum|antonymum)\s*$/u;

/** Začátek číslovaného tvrzení „1. Text…“ (ne datum „5. května“). */
const NUMBERED_ITEM = /^\s*\d{1,2}\.\s+\p{Lu}/u;

/**
 * Pokračovací řádek číslovaného tvrzení: předsazené číslo, text pokračuje odsazený pod textem.
 * `item` jsou dosavadní řádky tvrzení.
 */
export const continuesNumberedItem = (item: readonly Line[], line: Line): boolean => {
  const first = item[0];
  if (!first || !NUMBERED_ITEM.test(first.text) || NUMBERED_ITEM.test(line.text)) return false;
  const hang = line.x0 - first.x0;
  return (
    hang > 4 && hang <= 3 * first.size && item.slice(1).every((l) => Math.abs(l.x0 - line.x0) <= 2)
  );
};

/** Zkrácený řádek: volné místo na konci je aspoň tolik násobků velikosti písma (nezlomitelné dvojice slov ho nevyplní). */
export const SHORT_LINE_FACTOR = 4.5;

/** Šířka prvního slova řádku (do první mezery; nezlomitelná mezera slovo nekončí). */
function firstTokenWidth(line: Line): number {
  const first = line.runs[0];
  if (!first) return 0;
  let end = first.x;
  let prev: TextRun | null = null;
  let done = false;
  for (const run of line.runs) {
    if (done) break;
    if (prev && run.x - (prev.x + prev.w) > 0.18 * Math.max(prev.size, run.size)) break;
    const spans = charSpans(run.str, run.x, run.w, run.size);
    for (const span of spans) {
      if (/[ \t]/.test(span.ch)) {
        done = true;
        break;
      }
      end = span.x1;
    }
    prev = run;
  }
  return Math.max(0, end - first.x);
}

/**
 * Rozdělí řádky na odstavce: neobvykle velká mezera mezi řádky, řádek začínající odrážkou nebo
 * tvrzením, a řádek, který následuje po řádku zkrácenému tak, že by se první slovo dalšího řádku
 * ještě vešlo (běžné zalomení uvnitř odstavce to není: slovo se nevešlo, a proto je na dalším řádku).
 * Pravý okraj se bere jako nejdelší řádek bloku, takže se nikdy nerozdělí zalomení, které je
 * způsobeno šířkou sloupce; nejistý případ zůstává nerozdělený.
 */
/**
 * Mezera mezi řádky, která v PDF odděluje odstavce (mezera za odstavcem je o ≈2,5 b větší než
 * řádkování). Poměr 1,17 a rozdíl ≥ 1,5 b brání tomu, aby kolísání řádkování (smíšená písma) tvořilo odstavce.
 */
export const PARAGRAPH_GAP_FACTOR = 1.17;
export const PARAGRAPH_GAP_MIN_EXTRA = 1.5;
export const isParagraphGap = (gap: number, typical: number): boolean =>
  typical > 0 && gap > typical * PARAGRAPH_GAP_FACTOR && gap - typical >= PARAGRAPH_GAP_MIN_EXTRA;

export function splitParagraphs(lines: Line[]): Line[][] {
  if (lines.length === 0) return [];
  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i++) gaps.push(lines[i - 1]!.y - lines[i]!.y);
  const sortedGaps = [...gaps].sort((a, b) => a - b);
  const typical = sortedGaps[Math.floor((sortedGaps.length - 1) / 2)] ?? 0;
  const right = Math.max(...lines.map((l) => l.x1));
  // Vycentrované řádky: volné místo se měří šířkami řádků (ne pravým okrajem).
  const centers = lines.map((l) => (l.x0 + l.x1) / 2);
  const centered = lines.length > 1 && Math.max(...centers) - Math.min(...centers) <= 3;
  const widest = Math.max(...lines.map((l) => l.x1 - l.x0));
  const result: Line[][] = [[lines[0]!]];
  for (let i = 1; i < lines.length; i++) {
    const prev = lines[i - 1]!;
    const line = lines[i]!;
    const big = isParagraphGap(gaps[i - 1]!, typical);
    const marker = PARAGRAPH_MARKER.test(line.text) || CHOICE_LABEL_LINE.test(line.text);
    const room = centered ? widest - (prev.x1 - prev.x0) : right - prev.x1;
    const short =
      room >= firstTokenWidth(line) + 0.25 * line.size + 1.5 &&
      room >= SHORT_LINE_FACTOR * line.size;
    if (big || marker || short) result.push([line]);
    else result[result.length - 1]!.push(line);
  }
  return result;
}

// ---------- grafika: rámečky, podtržení, obrázky ----------

export interface Rule {
  orientation: 'h' | 'v';
  /** Souřadnice napříč (y pro vodorovné, x pro svislé). */
  at: number;
  from: number;
  to: number;
  /** Tloušťka čáry v bodech (je-li známa). */
  t?: number;
}

export function rulesOf(page: LayoutPage): Rule[] {
  const rules: Rule[] = [];
  for (const f of page.fills) {
    if (!f.rect) continue;
    const w = widthOf(f.box);
    const h = heightOf(f.box);
    if (h < 1.6 && w >= 4)
      rules.push({
        orientation: 'h',
        at: (f.box.y0 + f.box.y1) / 2,
        from: f.box.x0,
        to: f.box.x1,
        t: h,
      });
    else if (w < 1.6 && h >= 4)
      rules.push({
        orientation: 'v',
        at: (f.box.x0 + f.box.x1) / 2,
        from: f.box.y0,
        to: f.box.y1,
        t: w,
      });
  }
  for (const s of page.strokes) {
    if (Math.abs(s.y0 - s.y1) < 0.3 && Math.abs(s.x1 - s.x0) >= 4)
      rules.push({
        orientation: 'h',
        at: s.y0,
        from: Math.min(s.x0, s.x1),
        to: Math.max(s.x0, s.x1),
        t: s.width,
      });
    else if (Math.abs(s.x0 - s.x1) < 0.3 && Math.abs(s.y1 - s.y0) >= 4)
      rules.push({
        orientation: 'v',
        at: s.x0,
        from: Math.min(s.y0, s.y1),
        to: Math.max(s.y0, s.y1),
        t: s.width,
      });
  }
  return rules;
}

/** Uzavřené obdélníky složené z vodorovných a svislých čar. */
export function findFrames(rules: Rule[]): Box[] {
  const hs = rules.filter((r) => r.orientation === 'h');
  const vs = rules.filter((r) => r.orientation === 'v');
  const frames: Box[] = [];
  for (const top of hs) {
    for (const bottom of hs) {
      if (top.at - bottom.at < 8) continue;
      if (Math.abs(top.from - bottom.from) > 2.5 || Math.abs(top.to - bottom.to) > 2.5) continue;
      const left = vs.find(
        (v) => Math.abs(v.at - top.from) <= 2.5 && v.from <= bottom.at + 2 && v.to >= top.at - 2,
      );
      const right = vs.find(
        (v) => Math.abs(v.at - top.to) <= 2.5 && v.from <= bottom.at + 2 && v.to >= top.at - 2,
      );
      if (left && right) frames.push({ x0: top.from, x1: top.to, y0: bottom.at, y1: top.at });
    }
  }
  const unique: Box[] = [];
  for (const f of frames) {
    if (
      !unique.some(
        (u) =>
          Math.abs(u.x0 - f.x0) < 2 &&
          Math.abs(u.x1 - f.x1) < 2 &&
          Math.abs(u.y0 - f.y0) < 2 &&
          Math.abs(u.y1 - f.y1) < 2,
      )
    )
      unique.push(f);
  }
  return unique;
}

/**
 * Uzavřené rámečky pro označení odpovědi. Na rozdíl od `findFrames` smí být vodorovná hrana širší
 * než rámeček a svislá delší: navazující rámečky různé šířky mohou mít společnou hranu nakreslenou
 * jen jednou. Slouží jen k označení odpovědi; masky výřezů se dál řídí `findFrames`.
 */
export function findMarkFrames(rules: Rule[]): Box[] {
  const hs = rules.filter((r) => r.orientation === 'h');
  const vs = rules.filter((r) => r.orientation === 'v');
  const frames = findFrames(rules);
  for (const left of vs)
    for (const right of vs) {
      if (right.at - left.at < 4) continue;
      const y1 = Math.min(left.to, right.to);
      const y0 = Math.max(left.from, right.from);
      if (y1 - y0 < 8) continue;
      const edge = (y: number) =>
        hs.some(
          (h) => Math.abs(h.at - y) <= 2.5 && h.from <= left.at + 2.5 && h.to >= right.at - 2.5,
        );
      if (edge(y0) && edge(y1)) frames.push({ x0: left.at, x1: right.at, y0, y1 });
    }
  return frames;
}

/** Spojí rámečky, které na sebe svisle navazují (nebo se překrývají) a vodorovně se kryjí. */
export function joinFrames(frames: Box[]): Box[][] {
  const groups: Box[][] = [];
  for (const f of frames) {
    const touching = groups.filter((g) =>
      g.some(
        (b) =>
          Math.min(b.y1, f.y1) - Math.max(b.y0, f.y0) >= -2.5 &&
          Math.min(b.x1, f.x1) - Math.max(b.x0, f.x0) > 2,
      ),
    );
    for (const g of touching) groups.splice(groups.indexOf(g), 1);
    groups.push([...touching.flat(), f]);
  }
  return groups;
}

/**
 * Které možnosti uzavírá rámeček odpovědi. Spojené rámečky patří možnosti, když ve svislém rozsahu
 * leží účaří právě jednoho návěští a všechen text na těch řádcích je uvnitř. Návěští samo smí být
 * vně (těsný rámeček kolem výrazu). Rámeček jen přes část možnosti nebo přes víc možností je
 * `unclear`: odpověď pak zůstane nejistá. Obdélník mimo řádky možností je tabulka, ne označení.
 */
export function frameMarks(
  frames: Box[],
  labels: Array<TextRun | null>,
  runs: TextRun[],
  images: Box[],
): { marked: Set<number>; unclear: Set<number> } {
  const marked = new Set<number>();
  const unclear = new Set<number>();
  const labelRuns = new Set(labels);
  const content = runs.filter((r) => /\S/.test(r.str) && !labelRuns.has(r));
  for (const group of joinFrames(frames)) {
    const y0 = Math.min(...group.map((f) => f.y0));
    const y1 = Math.max(...group.map((f) => f.y1));
    const x1 = Math.max(...group.map((f) => f.x1));
    const hit = labels.flatMap((l, i) =>
      l && l.y + 1 > y0 && l.y + 1 < y1 && l.x < x1 ? [i] : [],
    );
    if (hit.length === 0 || (hit.length > 1 && hit.length === labels.length)) continue;
    if (hit.length > 1) {
      hit.forEach((i) => unclear.add(i));
      continue;
    }
    const label = labels[hit[0]!]!;
    const within = (x: number, y: number) => group.some((f) => inside(f, x, y, 2));
    const isIn = (r: TextRun) =>
      [r.x + 1, r.x + Math.max(1, r.w - 1)].every((x) => within(x, r.y + 0.3 * r.size));
    const rows = content.filter((r) => {
      const y = r.y + 0.3 * r.size;
      return y > y0 && y < y1 && r.x > label.x;
    });
    const filled =
      within(label.x + 1, label.y + 1) ||
      rows.some(isIn) ||
      images.some((b) => within((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2));
    if (!filled) continue;
    // Řádek těsně pod rámečkem bez vlastního návěští je nezarámované pokračování téže možnosti.
    const rest = content.some(
      (r) =>
        r.x > label.x &&
        r.y < y0 &&
        y0 - (r.y + 0.75 * r.size) < 0.25 * r.size &&
        !labels.some((l) => l && Math.abs(l.y - r.y) < 0.5 * l.size) &&
        labels.every((l) => !l || l.y > y0 || r.y - l.y > 0.8 * r.size),
    );
    (rows.every(isIn) && !rest ? marked : unclear).add(hit[0]!);
  }
  return { marked, unclear };
}

export function framedAreaRules(rules: Rule[], frames: Box[]): Set<Rule> {
  const used = new Set<Rule>();
  for (const rule of rules) {
    for (const f of frames) {
      const nearEdge =
        rule.orientation === 'h'
          ? (Math.abs(rule.at - f.y0) <= 2.5 || Math.abs(rule.at - f.y1) <= 2.5) &&
            rule.from >= f.x0 - 3 &&
            rule.to <= f.x1 + 3
          : (Math.abs(rule.at - f.x0) <= 2.5 || Math.abs(rule.at - f.x1) <= 2.5) &&
            rule.from >= f.y0 - 3 &&
            rule.to <= f.y1 + 3;
      if (nearEdge) used.add(rule);
    }
  }
  return used;
}

interface Graphics {
  images: number;
  /** Tvary, které nejsou obdélníky/čáry (křivky, kruhy, osy grafů). */
  shapes: number;
  /** Čáry mimo rámečky a podtržení (osy, značky, zlomkové čáry). */
  looseStrokes: number;
}

function rulesInArea(rules: Rule[], area: Box): number {
  return rules.filter((r) =>
    inside(
      area,
      r.orientation === 'h' ? (r.from + r.to) / 2 : r.at,
      r.orientation === 'h' ? r.at : (r.from + r.to) / 2,
    ),
  ).length;
}

function graphicsIn(page: LayoutPage, area: Box, ownRules: Set<Rule>): Graphics {
  const images = page.images.filter((b) =>
    inside(area, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2),
  ).length;
  const shapes = page.fills.filter(
    (f) => !f.rect && inside(area, (f.box.x0 + f.box.x1) / 2, (f.box.y0 + f.box.y1) / 2),
  ).length;
  const isOwn = (s: StrokedSegment) =>
    [...ownRules].some((r) =>
      r.orientation === 'h'
        ? Math.abs(s.y0 - r.at) < 0.3 &&
          Math.abs(s.y1 - r.at) < 0.3 &&
          Math.abs(Math.min(s.x0, s.x1) - r.from) < 0.3
        : Math.abs(s.x0 - r.at) < 0.3 &&
          Math.abs(s.x1 - r.at) < 0.3 &&
          Math.abs(Math.min(s.y0, s.y1) - r.from) < 0.3,
    );
  const strokes = page.strokes.filter(
    (s) => inside(area, (s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2) && !isOwn(s),
  );
  const diagonal = strokes.filter(
    (s) => Math.abs(s.x0 - s.x1) > 0.3 && Math.abs(s.y0 - s.y1) > 0.3,
  ).length;
  const looseStrokes = diagonal > 0 ? diagonal : strokes.length >= 4 ? strokes.length : 0;
  return { images, shapes, looseStrokes };
}

// ---------- stránky, pásma a bloky ----------

interface Band {
  y0: number;
  y1: number;
}

function bandsOf(page: LayoutPage): Band[] {
  const parts = page.fills
    .filter(
      (f) =>
        f.rect &&
        widthOf(f.box) < 2 &&
        heightOf(f.box) > 20 &&
        f.box.x0 >= DIVIDER_X[0] &&
        f.box.x1 <= DIVIDER_X[1],
    )
    .map((f) => ({ y0: f.box.y0, y1: f.box.y1 }))
    .sort((a, b) => b.y1 - a.y1);
  const merged: Band[] = [];
  for (const p of parts) {
    const last = merged[merged.length - 1];
    if (last && p.y1 >= last.y0 - 2) last.y0 = Math.min(last.y0, p.y0);
    else merged.push({ ...p });
  }
  return merged;
}

interface HeaderBar {
  number: number;
  column: 'left' | 'right' | 'full';
  box: Box;
}

function headerBarsOf(page: LayoutPage): HeaderBar[] {
  const bars: HeaderBar[] = [];
  for (const f of page.fills) {
    if (
      !f.rect ||
      !isGrey(f.color, GREY_HEADER) ||
      widthOf(f.box) < 200 ||
      heightOf(f.box) < 8 ||
      heightOf(f.box) > 20
    )
      continue;
    const label = runsIn(page.runs, f.box, 2)
      .map((r) => r.str)
      .join('')
      .trim();
    const m = /^(\d{1,3})\.$/.exec(label);
    if (!m) continue;
    bars.push({
      number: Number(m[1]),
      column: widthOf(f.box) > 450 ? 'full' : f.box.x1 < 297 ? 'left' : 'right',
      box: f.box,
    });
  }
  return bars;
}

function instructionBoxesOf(page: LayoutPage): Box[] {
  const parts = page.fills
    .filter(
      (f) =>
        f.rect && isGrey(f.color, GREY_INSTRUCTION) && widthOf(f.box) > 100 && heightOf(f.box) > 8,
    )
    .map((f) => ({ ...f.box }))
    .sort((a, b) => b.y1 - a.y1);
  const merged: Box[] = [];
  for (const part of parts) {
    const hit = merged.find(
      (m) =>
        Math.min(m.x1, part.x1) - Math.max(m.x0, part.x0) >
          0.5 * Math.min(widthOf(m), widthOf(part)) &&
        part.y1 >= m.y0 - 3 &&
        part.y0 <= m.y1 + 3,
    );
    if (hit) {
      hit.x0 = Math.min(hit.x0, part.x0);
      hit.x1 = Math.max(hit.x1, part.x1);
      hit.y0 = Math.min(hit.y0, part.y0);
      hit.y1 = Math.max(hit.y1, part.y1);
    } else merged.push(part);
  }
  return merged.sort((a, b) => b.y1 - a.y1);
}

function pageHeader(page: LayoutPage): { code: string | null; name: string | null } {
  const top = page.runs.filter((r) => r.y > 770);
  const lines = buildLines(top);
  const name = lines.map((l) => l.text).find((t) => /oddíl/i.test(t)) ?? null;
  const code = lines.map((l) => l.text).find((t) => /^\d{1,4}\s+.*\s\d{1,4}$/.test(t)) ?? null;
  const nameOnly = name ? (/(\p{L}+\s+oddíl)/iu.exec(name)?.[1] ?? name) : null;
  const codeOnly = code ? (/^(\d{1,4})/.exec(code)?.[1] ?? null) : null;
  return { code: codeOnly, name: nameOnly };
}

// ---------- rozbor jedné otázky ----------

const LABEL_RE = /^\(([A-H])\)\s*/;

interface RawOption {
  label: string;
  lines: Line[];
  labelRun: TextRun | null;
  /** Běhy textu po řádcích (bez návěští). */
  textLines: TextRun[][];
  textRuns: TextRun[];
  bold: BoldState;
}

function classifyBold(textRuns: TextRun[]): BoldState {
  const letters = textRuns.filter((r) => /\S/.test(r.str));
  if (letters.length === 0) return 'none';
  const bold = letters.filter((r) => r.bold).length;
  return bold === 0 ? 'none' : bold === letters.length ? 'all' : 'mixed';
}

function splitOptions(lines: Line[]): {
  stemLines: Line[];
  options: RawOption[];
  between: Array<{ afterOption: number; lines: Line[] }>;
} {
  const options: RawOption[] = [];
  const stemLines: Line[] = [];
  const between: Array<{ afterOption: number; lines: Line[] }> = [];
  let current: RawOption | null = null;
  const firstLineGap = splitParagraphs(lines);
  void firstLineGap;
  const typicalGap = (() => {
    const gaps: number[] = [];
    for (let i = 1; i < lines.length; i++) gaps.push(lines[i - 1]!.y - lines[i]!.y);
    gaps.sort((a, b) => a - b);
    return gaps[Math.floor((gaps.length - 1) / 2)] ?? 0;
  })();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const first = line.runs[0];
    const m = LABEL_RE.exec(line.text);
    const merged = first ? /^\(([A-H])\)\s*(\S.*)$/s.exec(first.str) : null;
    if (m && first && /^\([A-H]\)$/.test(first.str.trim())) {
      const textRuns = line.runs.slice(1);
      current = {
        label: m[1]!,
        lines: [line],
        labelRun: first,
        textLines: [textRuns],
        textRuns: [...textRuns],
        bold: 'none',
      };
      options.push(current);
    } else if (m && first && merged) {
      // Návěští a text jsou v jednom běhu (stejný font): text běhu je bez návěští.
      const rest: TextRun = { ...first, str: merged[2]! };
      current = {
        label: m[1]!,
        lines: [line],
        labelRun: first,
        textLines: [[rest, ...line.runs.slice(1)]],
        textRuns: [rest, ...line.runs.slice(1)],
        bold: 'none',
      };
      options.push(current);
    } else if (current) {
      const gap = lines[i - 1]!.y - line.y;
      // Nepopsaný řádek s velkou mezerou za možností je mezititulek další skupiny, ne pokračování.
      // Mezititulek leží ve sloupci návěští; pokračování možnosti (druhý řádek vzorce, zlomek) je
      // odsazené do sloupce textu. Samotná velká mezera proto skupinu nerozděluje.
      const labelX = current.labelRun?.x ?? line.x0;
      if (typicalGap > 0 && gap > typicalGap * 1.3 && line.x0 <= labelX + 8) {
        const entry = between.find((b) => b.afterOption === options.length - 1);
        if (entry) entry.lines.push(line);
        else between.push({ afterOption: options.length - 1, lines: [line] });
        current = null;
      } else {
        current.lines.push(line);
        current.textLines.push(line.runs);
        current.textRuns.push(...line.runs);
      }
    } else if (options.length > 0) {
      const entry = between.find((b) => b.afterOption === options.length - 1);
      if (entry) entry.lines.push(line);
      else between.push({ afterOption: options.length - 1, lines: [line] });
    } else {
      stemLines.push(line);
    }
  }
  for (const o of options) o.bold = classifyBold(o.textRuns);
  return { stemLines, options, between };
}

function expectedLabels(count: number, start: string): string[] {
  const base = start.charCodeAt(0);
  return Array.from({ length: count }, (_, i) => String.fromCharCode(base + i));
}

interface QuestionInput {
  page: LayoutPage;
  bar: HeaderBar;
  area: Box;
  pageFrames: Box[];
  pageRules: Rule[];
}

function parseQuestion(input: QuestionInput, contextIds: string[]): ParsedQuestion {
  const { page, bar, area, pageFrames, pageRules } = input;
  const reasons = new Set<ReviewReason>();
  const runs = runsIn(page.runs, area, 3);
  const lines = buildLines(runs);

  const inArea = (f: Box) =>
    f.x0 >= area.x0 - 8 && f.x1 <= area.x1 + 8 && f.y0 >= area.y0 - 3 && f.y1 <= area.y1 + 3;
  const frames = pageFrames.filter(inArea);
  const ownRules = framedAreaRules(pageRules, frames);
  const graphics = graphicsIn(page, area, ownRules);
  if (graphics.images > 0) reasons.add('has-image');
  if (graphics.shapes > 0 || graphics.looseStrokes > 0) reasons.add('has-graphic');

  const underlines: StrokedSegment[] = pageRules
    .filter(
      (r) => r.orientation === 'h' && !ownRules.has(r) && inside(area, (r.from + r.to) / 2, r.at),
    )
    .map((r) => ({ x0: r.from, x1: r.to, y0: r.at, y1: r.at, width: 0.5, dashed: false }));

  if (runs.some((r) => r.symbol)) reasons.add('math-symbol');
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1]!;
    const b = lines[i]!;
    const overlap = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
    if (
      a.y - b.y < 0.75 * Math.min(a.size, b.size) &&
      overlap > 0 &&
      Math.abs(a.size - b.size) < 99
    )
      reasons.add('baseline-shift');
  }
  if (lines.some((l, i) => /\w-$/.test(l.text) && i < lines.length - 1))
    reasons.add('line-hyphenation');

  const { stemLines, options, between } = splitOptions(lines);
  // Kurzíva se zachovává v zadání i v možnostech (je to obsah: názvy, proměnné), tučné ne.
  if (stemLines.length === 0) reasons.add('stem-empty');
  if (hasVaryingIndent(stemLines)) reasons.add('indentation');

  // Označení odpovědi rámečkem (i z víc navazujících rámečků).
  const marks = frameMarks(
    findMarkFrames(pageRules).filter(inArea),
    options.map((o) => o.labelRun),
    runs,
    page.images.filter((b) => inside(area, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2)),
  );
  // Rámeček kolem jiného počtu návěští než jednoho se pro převod obsahu bere jako tabulka.
  const labelPoints = options.map((o) =>
    o.labelRun ? { x: o.labelRun.x + 1, y: o.labelRun.y + 1 } : null,
  );
  let tableLike = false;
  for (const f of frames) {
    const containing = labelPoints
      .map((p, i) => (p && inside(f, p.x, p.y) ? i : -1))
      .filter((i) => i >= 0);
    if (containing.length !== 1) tableLike = true;
  }
  const looseVertical = pageRules.filter(
    (r) =>
      r.orientation === 'v' &&
      !ownRules.has(r) &&
      inside(area, r.at, (r.from + r.to) / 2) &&
      r.to - r.from >= 8 &&
      r.at > area.x0 + 3 &&
      r.at < area.x1 - 3,
  );
  if (tableLike || looseVertical.length > 0) reasons.add('has-table');

  // Skupiny možností (A–D, E–H, …) rozděleny podle návěští.
  const groupsRaw: RawOption[][] = [];
  for (const o of options) {
    const last = groupsRaw[groupsRaw.length - 1];
    const prev = last?.[last.length - 1];
    const consecutive = prev && o.label.charCodeAt(0) === prev.label.charCodeAt(0) + 1;
    // Nová skupina začíná i tehdy, když před možností stojí nadpis (např. „synonymum“ / „antonymum“).
    const headingBefore = prev
      ? between.some((b) => b.afterOption === options.indexOf(prev))
      : false;
    if (consecutive && !headingBefore) last!.push(o);
    else groupsRaw.push([o]);
  }
  for (const g of groupsRaw) {
    const start = g[0]!.label;
    if (g.length < 2 || g.map((o) => o.label).join('') !== expectedLabels(g.length, start).join(''))
      reasons.add('option-labels-unexpected');
  }
  if (groupsRaw.length === 0) reasons.add('option-labels-unexpected');
  if (groupsRaw.length > 1) reasons.add('two-option-groups');

  // Nadpisy skupin: nepopsané řádky mezi skupinami + poslední odstavec zadání (u první skupiny).
  const headingFor = (groupIndex: number): Line[] => {
    if (groupIndex === 0) return [];
    const firstOfGroup = groupsRaw[groupIndex]![0]!;
    const index = options.indexOf(firstOfGroup);
    return between.find((b) => b.afterOption === index - 1)?.lines ?? [];
  };

  const stemParagraphLines = splitParagraphs(stemLines);
  let firstGroupHeading: Line[] = [];
  if (groupsRaw.length > 1 && stemParagraphLines.length > 1) {
    firstGroupHeading = stemParagraphLines.pop()!;
  }

  const stem = stemParagraphLines
    .map((p) => inlinesFor(p, underlines, true))
    .filter((p) => p.length > 0);
  const groups: CleanGroup[] = groupsRaw.map((g, gi) => {
    const headingLines = gi === 0 ? firstGroupHeading : headingFor(gi);
    return {
      heading: headingLines.length ? inlinesFor(headingLines, [], false) : null,
      options: g.map((o) => {
        const textRuns = o.textRuns;
        // Řádky se spojují mezerou (zalomení řádku mezi slovy), ne přímým napojením.
        const text = o.textLines
          .map((runsOfLine) => joinRuns(runsOfLine))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (text === '') reasons.add('option-text-empty');
        if (
          underlines.some((u) =>
            textRuns.some(
              (r) =>
                r.y - 3.6 <= u.y0 &&
                u.y0 <= r.y + 0.6 &&
                center(r).x >= u.x0 - 0.8 &&
                center(r).x <= u.x1 + 0.8,
            ),
          )
        )
          reasons.add('option-underline');
        const optionLines: Line[] = o.textLines
          .filter((rs) => rs.length > 0)
          .map((rs) => ({
            y: rs[0]!.y,
            x0: Math.min(...rs.map((r) => r.x)),
            x1: Math.max(...rs.map((r) => r.x + r.w)),
            size: Math.max(...rs.map((r) => r.size)),
            runs: rs,
            text: joinRuns(rs),
          }));
        return { label: o.label, text, inlines: inlinesFor(optionLines, [], false) };
      }),
    };
  });
  // Kontrola úplnosti: každý znak textu v oblasti otázky musí být v rekonstruovaném obsahu.
  const count = (text: string) => text.replace(/\s+/g, '').length;
  const rebuilt =
    stem.reduce((n, p) => n + count(p.map((i) => i.text).join('')), 0) +
    groups.reduce(
      (n, g) =>
        n +
        (g.heading ? count(g.heading.map((i) => i.text).join('')) : 0) +
        g.options.reduce((m, o) => m + 3 + count(o.text), 0),
      0,
    );
  const original = runs.reduce((n, r) => n + count(r.str), 0) - count(`${bar.number}.`) * 0;
  if (rebuilt !== original) reasons.add('text-coverage');
  // Nezávislá kontrola pořadí: pořadí znaků v toku PDF (jak je zapsal Word) musí odpovídat
  // pořadí v rekonstruovaném textu. Jiné pořadí = možná chybně složené řádky, ruční kontrola.
  const compact = (text: string) => text.replace(/\s+/g, '');
  const streamText = compact(runs.map((r) => r.str).join(''));
  const rebuiltText = compact(
    [
      ...stem.map((p) => p.map((i) => i.text).join('')),
      ...groups.flatMap((g) => [
        g.heading ? g.heading.map((i) => i.text).join('') : '',
        ...g.options.map((o) => `(${o.label})${o.text}`),
      ]),
    ].join(''),
  );
  if (streamText !== rebuiltText) reasons.add('text-order');
  const signals = {
    groups: groupsRaw.map((g) =>
      g.map((o): OptionSignal => ({
        label: o.label,
        bold: o.bold,
        framed: marks.marked.has(options.indexOf(o)),
        frameUnclear: marks.unclear.has(options.indexOf(o)),
      })),
    ),
  };

  return {
    number: bar.number,
    page: page.page,
    column: bar.column,
    box: area,
    clean: { stem, groups },
    signals,
    reasons: [...reasons].sort(),
    ownReasons: [...reasons].sort(),
    contextIds,
  };
}

// ---------- stránka → bloky ----------

interface PageBlocks {
  questions: Array<{ bar: HeaderBar; area: Box }>;
  /** Sloupcové předehry (text/obrázek před první otázkou ve sloupci). */
  preambles: Array<{ area: Box; column: 'left' | 'right'; beforeNumber: number | null }>;
  /** `graphicArea`: oblast včetně prostoru pod textem až k další překážce (grafy, obrázky). */
  fullWidth: Array<{ area: Box; graphicArea: Box; kind: 'instruction' | 'text' }>;
}

function bodyTopOf(page: LayoutPage): number {
  const header = page.fills.find(
    (f) => f.rect && heightOf(f.box) > 30 && widthOf(f.box) > 400 && f.box.y1 > 800,
  );
  return header ? header.box.y0 : 770;
}

/** Počet grafických prvků (obrázky, křivky, šikmé čáry) mimo všechny rozpoznané oblasti. */
function orphanGraphics(page: LayoutPage, regions: Box[]): number {
  const top = bodyTopOf(page);
  const points: Array<{ x: number; y: number }> = [
    ...page.images.map((b) => ({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 })),
    ...page.fills
      .filter((f) => !f.rect)
      .map((f) => ({ x: (f.box.x0 + f.box.x1) / 2, y: (f.box.y0 + f.box.y1) / 2 })),
    ...page.strokes
      .filter((s) => Math.abs(s.x0 - s.x1) > 0.3 && Math.abs(s.y0 - s.y1) > 0.3)
      .map((s) => ({ x: (s.x0 + s.x1) / 2, y: (s.y0 + s.y1) / 2 })),
  ].filter((p) => p.y < top && p.y > FOOTER_Y);
  return points.filter((p) => !regions.some((r) => inside(r, p.x, p.y, 2))).length;
}

function layoutBlocks(page: LayoutPage): PageBlocks {
  const bands = bandsOf(page);
  const bars = headerBarsOf(page);
  const boxes = instructionBoxesOf(page);
  const result: PageBlocks = { questions: [], preambles: [], fullWidth: [] };
  const bodyTop = (() => {
    const header = page.fills.find(
      (f) => f.rect && heightOf(f.box) > 30 && widthOf(f.box) > 400 && f.box.y1 > 800,
    );
    return header ? header.box.y0 : 770;
  })();
  const bandCovers = (y: number) => bands.some((b) => y <= b.y1 + 1 && y >= b.y0 - 1);

  // Otázky ve dvou sloupcích.
  for (const band of bands) {
    for (const column of ['left', 'right'] as const) {
      const cols = column === 'left' ? LEFT_COLUMN : RIGHT_COLUMN;
      const colBars = bars
        .filter((b) => b.column === column && b.box.y1 <= band.y1 + 4 && b.box.y0 >= band.y0 - 4)
        .sort((a, b) => b.box.y1 - a.box.y1);
      const firstTop = colBars[0]?.box.y1 ?? band.y0;
      if (colBars.length === 0 || firstTop < band.y1 - 12) {
        result.preambles.push({
          area: { x0: cols.x0, x1: cols.x1, y0: firstTop, y1: band.y1 },
          column: column as 'left' | 'right',
          beforeNumber: colBars[0]?.number ?? null,
        });
      }
      colBars.forEach((bar, i) => {
        const next = colBars[i + 1];
        const bottom = next ? next.box.y1 + 0.5 : band.y0 - 4;
        result.questions.push({
          bar,
          area: { x0: cols.x0, x1: cols.x1, y0: bottom, y1: bar.box.y0 },
        });
      });
    }
  }

  // Otázky ve sloupci bez dělicí čáry (např. poslední otázka, která přetekla na další stranu).
  const covered = new Set(result.questions.map((q) => q.bar));
  const orphanBars = bars.filter((b) => b.column !== 'full' && !covered.has(b));
  const stopLineY = buildLines(page.runs.filter((r) => r.y > FOOTER_Y && r.y < bodyTop))
    .filter((l) => /^STOP\b/i.test(l.text))
    .map((l) => l.y + l.size + 2);
  for (const bar of orphanBars) {
    const cols = bar.column === 'left' ? LEFT_COLUMN : RIGHT_COLUMN;
    const below = [
      ...orphanBars
        .filter((o) => o.column === bar.column && o.box.y1 < bar.box.y0 - 2)
        .map((o) => o.box.y1),
      ...stopLineY.filter((y) => y < bar.box.y0 - 2),
      ...boxes.map((b) => b.y1).filter((y) => y < bar.box.y0 - 2),
      FOOTER_Y,
    ];
    result.questions.push({
      bar,
      area: { x0: cols.x0, x1: cols.x1, y0: Math.max(...below) + 0.5, y1: bar.box.y0 },
    });
  }

  // Otázky přes celou šířku: končí u nejbližší další zarážky pod nimi.
  const fullBars = bars.filter((b) => b.column === 'full');
  const stops = [
    ...fullBars.map((b) => b.box.y1),
    ...boxes.map((b) => b.y1),
    ...bands.map((b) => b.y1),
    ...stopLineY,
    FOOTER_Y,
  ];
  for (const bar of fullBars) {
    const below = stops.filter((y) => y < bar.box.y0 - 2);
    const bottom = below.length ? Math.max(...below) + 0.5 : FOOTER_Y;
    result.questions.push({
      bar,
      area: { x0: LEFT_COLUMN.x0, x1: RIGHT_COLUMN.x1, y0: bottom, y1: bar.box.y0 },
    });
  }
  const inQuestion = (x: number, y: number) =>
    result.questions.some((q) => inside(q.area, x, y, 0.5) || inside(q.bar.box, x, y, 2));

  // Plnošířkové úseky mimo pásma a otázky: instrukce (šedý box) a ostatní text.
  const used: Box[] = [];
  for (const box of boxes) {
    if (bandCovers((box.y0 + box.y1) / 2)) continue;
    result.fullWidth.push({ area: box, graphicArea: box, kind: 'instruction' });
    used.push(box);
  }
  const free = page.runs.filter((r) => {
    const c = center(r);
    if (r.y > bodyTop - 1 || r.y < FOOTER_Y) return false;
    if (bandCovers(r.y + r.size * 0.25)) return false;
    if (used.some((b) => inside(b, c.x, r.y + r.size * 0.25, 2))) return false;
    if (inQuestion(c.x, r.y + r.size * 0.25)) return false;
    return true;
  });
  const freeLines = buildLines(free);
  const separators = [
    ...used,
    ...bands.map((b) => ({ x0: 0, x1: 600, y0: b.y0, y1: b.y1 })),
    ...result.questions.map((q) => ({ ...q.area, y1: q.bar.box.y1 })),
  ];
  let chunk: Line[] = [];
  const flush = () => {
    if (chunk.length === 0) return;
    const last = chunk[chunk.length - 1]!;
    const area = {
      x0: Math.min(...chunk.map((l) => l.x0)),
      x1: Math.max(...chunk.map((l) => l.x1)),
      y0: last.y - 3,
      y1: chunk[0]!.y + chunk[0]!.size,
    };
    // Grafy a obrázky mohou ležet pod textem (až k další překážce), proto širší oblast pro grafiku.
    const below = separators.filter((b) => b.y1 < last.y - 2).map((b) => b.y1);
    const floor = below.length ? Math.max(...below) : FOOTER_Y;
    result.fullWidth.push({
      kind: 'text',
      area,
      graphicArea: { x0: 0, x1: 600, y0: floor, y1: area.y1 },
    });
    chunk = [];
  };
  for (const line of freeLines) {
    const prev = chunk[chunk.length - 1];
    const blockedBetween = prev && separators.some((b) => b.y0 < prev.y - 2 && b.y1 > line.y + 2);
    // Nový blok začíná u překážky nebo u nadpisu zdrojového textu („TEXT K ÚLOHÁM …“).
    if (prev && (blockedBetween || /^TEXT\s+K\s+ÚLOH/i.test(line.text))) flush();
    chunk.push(line);
  }
  flush();
  return result;
}

// ---------- celý dokument ----------

const EXPLICIT_RANGE = /ÚLOH[ÁAÝ]M?\s+(\d+)\s+(?:AŽ|A)\s+(\d+)/i;

/** Rozdělí řádek na buňky podle velkých mezer (údaje na titulní straně jsou ve dvou sloupcích). */
function splitCells(line: Line, gap = 25): string[] {
  const cells: TextRun[][] = [[]];
  let prev: TextRun | null = null;
  for (const run of line.runs) {
    if (prev && run.x - (prev.x + prev.w) > gap) cells.push([]);
    cells[cells.length - 1]!.push(run);
    prev = run;
  }
  return cells.map((c) => joinRuns(c)).filter((t) => t !== '');
}

function coverFacts(page: LayoutPage): CoverFacts {
  const lines = buildLines(page.runs)
    .map((l) => l.text)
    .filter((t) => t !== '');
  const fields: Record<string, string> = {};
  for (const line of buildLines(page.runs.filter((r) => r.y < 260))) {
    for (const cell of splitCells(line)) {
      const m = /^(.+?):\s*(.+)$/.exec(cell);
      if (m) fields[m[1]!.trim()] = m[2]!.trim();
    }
  }
  return { lines, fields };
}

export function analyzeStructure(
  layout: LayoutDocument,
  corrections: readonly SourceCorrection[] = SOURCE_CORRECTIONS,
): Structure {
  const problems: string[] = [];
  const pages: PageSummary[] = [];
  const questions: ParsedQuestion[] = [];
  const contexts: ContextBlock[] = [];
  let cover: CoverFacts | null = null;
  let contextCounter = 0;
  /** Poslední instrukce platí pro následující otázky, dokud nepřijde další. */
  let activeInstruction: string | null = null;
  /** Oddíl poslední stránky s otázkami; skupinová instrukce nikdy nepřechází do dalšího oddílu. */
  let activeSection: string | null | undefined;

  for (const page of layout.pages) {
    const header = pageHeader(page);
    const blocks = layoutBlocks(page);
    const isCover =
      page.page === 1 && buildLines(page.runs).some((l) => /Počet\s*(úloh|účastník)/.test(l.text));
    if (isCover) {
      cover = coverFacts(page);
      pages.push({
        page: page.page,
        kind: 'cover',
        sectionCode: null,
        sectionName: null,
        questionNumbers: [],
      });
      continue;
    }
    if (blocks.questions.length > 0) {
      if (activeSection !== undefined && header.name !== activeSection) activeInstruction = null;
      activeSection = header.name;
    }
    const pageRules = rulesOf(page);
    const pageFrames = findFrames(pageRules);

    // Pořadí čtení: instrukce/text shora dolů, sloupce po pásmech. Kontexty vznikají v pořadí y.
    const ordered: Array<{ y: number; apply: () => void }> = [];
    for (const fw of blocks.fullWidth) {
      ordered.push({
        y: fw.area.y1,
        apply: () => {
          const lines = buildLines(runsIn(page.runs, fw.area, 2));
          const reasons: ReviewReason[] = [];
          const graphics = graphicsIn(page, fw.graphicArea, new Set());
          if (graphics.images > 0 || graphics.shapes > 0 || graphics.looseStrokes > 0)
            reasons.push('shared-context-graphic');
          if (rulesInArea(pageRules, fw.graphicArea) >= 4) reasons.push('shared-context-table');
          if (hasVaryingIndent(lines)) reasons.push('indentation');
          const paragraphs = splitParagraphs(lines)
            .map((p) => inlinesFor(p, [], true))
            .filter((p) => p.length > 0);
          const text = paragraphs.map((p) => p.map((i) => i.text).join('')).join(' ');
          const id = `ctx-${String(++contextCounter).padStart(2, '0')}`;
          const range = EXPLICIT_RANGE.exec(text);
          const hasQuestions = blocks.questions.length > 0;
          const kind: ContextBlock['kind'] = /^\s*STOP\b/i.test(text)
            ? 'boundary'
            : !hasQuestions
              ? 'page-text'
              : fw.kind === 'instruction'
                ? 'instruction'
                : range
                  ? 'stimulus'
                  : 'text';
          const block: ContextBlock = {
            id,
            kind,
            page: page.page,
            paragraphs,
            appliesTo: range
              ? Array.from(
                  { length: Number(range[2]) - Number(range[1]) + 1 },
                  (_, i) => Number(range[1]) + i,
                )
              : [],
            appliesToSource: range
              ? 'explicit-range'
              : kind === 'instruction'
                ? 'sequence'
                : 'inferred',
            reasons,
            top: fw.area.y1,
            area: fw.area,
            graphicArea: fw.graphicArea,
          };
          if (kind === 'instruction') {
            // Instrukce oddílu: nadpis „INSTRUKCE PRO … ODDÍL“, nebo (bez nadpisu) znění instrukce
            // analytického oddílu na začátku analytického oddílu.
            const startsAnalytic =
              /analytick/i.test(header.name ?? '') &&
              !pages.some((p) => p.kind === 'test' && p.sectionName === header.name);
            block.scope =
              /^\s*INSTRUKCE\s+PRO\b/i.test(text) ||
              (startsAnalytic && isAnalyticInstructionText(text))
                ? 'section'
                : 'group';
          }
          contexts.push(block);
        },
      });
    }
    for (const pre of blocks.preambles) {
      ordered.push({
        y: pre.area.y1,
        apply: () => {
          const lines = buildLines(runsIn(page.runs, pre.area, 2));
          const graphics = graphicsIn(page, pre.area, new Set());
          const reasons: ReviewReason[] = [];
          if (graphics.images > 0 || graphics.shapes > 0 || graphics.looseStrokes > 0)
            reasons.push('shared-context-graphic');
          if (rulesInArea(pageRules, pre.area) >= 4) reasons.push('shared-context-table');
          if (lines.length === 0 && reasons.length === 0) return;
          const paragraphs = splitParagraphs(lines)
            .map((p) => inlinesFor(p, [], true))
            .filter((p) => p.length > 0);
          const text = paragraphs.map((p) => p.map((i) => i.text).join('')).join(' ');
          const range = EXPLICIT_RANGE.exec(text);
          const id = `ctx-${String(++contextCounter).padStart(2, '0')}`;
          contexts.push({
            id,
            kind: range ? 'stimulus' : 'text',
            page: page.page,
            paragraphs,
            appliesTo: range
              ? Array.from(
                  { length: Number(range[2]) - Number(range[1]) + 1 },
                  (_, i) => Number(range[1]) + i,
                )
              : pre.beforeNumber != null
                ? [pre.beforeNumber]
                : [],
            appliesToSource: range ? 'explicit-range' : 'inferred',
            reasons,
            top: pre.area.y1,
            area: pre.area,
            ...(/^vlevo\s+vpravo$/i.test(text) ? { role: 'column-headings' as const } : {}),
          });
        },
      });
    }
    ordered.sort((a, b) => b.y - a.y);
    ordered.forEach((o) => o.apply());
    const lastOnPage = contexts
      .filter((c) => c.kind === 'instruction' && c.scope !== 'section' && c.page === page.page)
      .sort((a, b) => a.top - b.top)[0];

    const qs = blocks.questions.sort((a, b) => a.bar.number - b.bar.number);
    for (const q of qs) {
      // Instrukce platí od svého umístění: nejbližší nad otázkou na stránce, jinak poslední z předchozích stran.
      const here = contexts
        .filter(
          (c) =>
            c.kind === 'instruction' &&
            c.scope !== 'section' &&
            c.page === page.page &&
            c.top >= q.bar.box.y1 - 1,
        )
        .sort((a, b) => a.top - b.top)[0];
      const ids = here ? [here.id] : activeInstruction ? [activeInstruction] : [];
      questions.push(parseQuestion({ page, bar: q.bar, area: q.area, pageFrames, pageRules }, ids));
    }
    const regions = [
      ...blocks.questions.flatMap((q) => [q.area, q.bar.box]),
      ...blocks.preambles.map((p) => p.area),
      ...blocks.fullWidth.map((f) => f.graphicArea),
    ];
    const orphans = qs.length > 0 ? orphanGraphics(page, regions) : 0;
    if (orphans > 0) {
      problems.push(
        `Strana ${page.page}: ${orphans} grafických prvků mimo rozpoznané oblasti; otázky na straně vyžadují ruční kontrolu.`,
      );
      for (const q of questions)
        if (q.page === page.page && !q.reasons.includes('unassigned-graphic')) {
          q.reasons.push('unassigned-graphic');
          q.ownReasons.push('unassigned-graphic');
        }
    }
    // Text na stránce s otázkami, který nepatří do žádné rozpoznané oblasti, by se jinak tiše ztratil.
    const textRegions = [
      ...blocks.questions.flatMap((q) => [q.area, q.bar.box]),
      ...blocks.preambles.map((p) => p.area),
      ...blocks.fullWidth.map((f) => f.area),
    ];
    const lostText = qs.length
      ? page.runs.filter(
          (r) =>
            r.y < bodyTopOf(page) - 1 &&
            r.y > FOOTER_Y &&
            r.str.trim() !== '' &&
            !textRegions.some((reg) => inside(reg, center(r).x, r.y + r.size * 0.25, 3)),
        )
      : [];
    if (lostText.length > 0) {
      problems.push(
        `Strana ${page.page}: ${lostText.length} textových úseků mimo rozpoznané oblasti („${joinRuns(lostText.slice(0, 6))}…“); otázky na straně vyžadují ruční kontrolu.`,
      );
      for (const q of questions)
        if (q.page === page.page && !q.reasons.includes('unassigned-text')) {
          q.reasons.push('unassigned-text');
          q.ownReasons.push('unassigned-text');
        }
    }
    if (lastOnPage) activeInstruction = lastOnPage.id;
    pages.push({
      page: page.page,
      kind: qs.length ? 'test' : 'other',
      sectionCode: header.code,
      sectionName: header.name,
      questionNumbers: qs.map((q) => q.bar.number),
    });
  }

  // Kontexty s výslovným rozsahem se připojí k otázkám; instrukce podle pořadí byla přidána už výše.
  for (const ctx of contexts) {
    if (ctx.kind === 'instruction') continue;
    for (const q of questions) {
      if (ctx.appliesTo.includes(q.number) && !q.contextIds.includes(ctx.id))
        q.contextIds.push(ctx.id);
    }
  }
  // Text bez výslovného rozsahu (např. další tabulka u téhož zdroje) se odhadem váže k nejbližšímu
  // předchozímu zdroji na téže straně. Je to jen odhad, proto zůstává označený jako „inferred“.
  for (const ctx of contexts) {
    if (ctx.kind !== 'text' || ctx.appliesTo.length > 0) continue;
    const previous = [...contexts]
      .filter(
        (c) =>
          c.page === ctx.page &&
          c.kind === 'stimulus' &&
          c.appliesToSource === 'explicit-range' &&
          c.top > ctx.top,
      )
      .sort((a, b) => a.top - b.top)[0];
    if (previous) {
      ctx.appliesTo = [...previous.appliesTo];
      ctx.appliesToSource = 'inferred';
      for (const q of questions)
        if (ctx.appliesTo.includes(q.number) && !q.contextIds.includes(ctx.id))
          q.contextIds.push(ctx.id);
    }
  }
  // Zdokumentované opravy zdroje: otázka dostane všechny společné texty jiné otázky.
  for (const fix of corrections.filter((c) => c.pdfSha256 === layout.source.sha256)) {
    const target = questions.find((q) => q.number === fix.question);
    const shared = contexts.filter(
      (c) => (c.kind === 'stimulus' || c.kind === 'text') && c.appliesTo.includes(fix.sharedTextAs),
    );
    if (!target || shared.length === 0)
      throw new Error(`Oprava zdroje pro otázku ${fix.question} v ${fix.testId} nemá co doplnit.`);
    for (const ctx of shared) {
      if (!ctx.appliesTo.includes(target.number)) ctx.appliesTo.push(target.number);
      if (!target.contextIds.includes(ctx.id)) target.contextIds.push(ctx.id);
    }
  }
  // Pořadí kontextů u otázky: oddíl → skupina → společný text → otázka.
  const sectionOfPage = new Map(pages.map((p) => [p.page, p.sectionName]));
  for (const ctx of contexts) {
    if (ctx.kind !== 'instruction' || ctx.scope !== 'section') continue;
    const name = sectionOfPage.get(ctx.page);
    for (const q of questions) {
      if (
        q.page >= ctx.page &&
        sectionOfPage.get(q.page) === name &&
        !q.contextIds.includes(ctx.id)
      )
        q.contextIds.unshift(ctx.id);
    }
  }
  // Instrukce bez nadpisu na začátku prvé strany pozdějšího oddílu: z PDF nelze poznat, zda platí
  // pro celý oddíl, nebo jen pro skupinu, proto se označí.
  const testPages = pages.filter((p) => p.kind === 'test');
  const sectionNames = [...new Set(testPages.map((p) => p.sectionName))];
  for (const ctx of contexts) {
    if (ctx.kind !== 'instruction' || ctx.scope === 'section') continue;
    const name = sectionOfPage.get(ctx.page);
    const firstPage = Math.min(
      ...testPages.filter((p) => p.sectionName === name).map((p) => p.page),
    );
    const topmost = contexts
      .filter((c) => c.page === ctx.page && c.kind !== 'boundary')
      .sort((a, b) => b.top - a.top)[0];
    if (
      ctx.page === firstPage &&
      sectionNames.indexOf(name ?? null) > 0 &&
      topmost?.id === ctx.id
    ) {
      ctx.reasons.push('instruction-scope-uncertain');
    }
  }
  // Nadpisy sloupců platí pro otázky téhož sloupce a téže skupiny od první otázky dál.
  for (const ctx of contexts) {
    if (ctx.role !== 'column-headings' || ctx.appliesTo.length === 0) continue;
    const base = questions.find((q) => q.number === ctx.appliesTo[0]);
    if (!base) continue;
    const group = base.contextIds.filter(
      (id) => contexts.find((c) => c.id === id)?.kind === 'instruction',
    );
    const covered = questions.filter(
      (q) =>
        q.page === base.page &&
        q.column === base.column &&
        q.number >= base.number &&
        group.every((id) => q.contextIds.includes(id)),
    );
    ctx.appliesTo = covered.map((q) => q.number);
    for (const q of covered) if (!q.contextIds.includes(ctx.id)) q.contextIds.push(ctx.id);
  }
  for (const ctx of contexts) {
    if (ctx.kind !== 'instruction') continue;
    ctx.appliesTo = questions.filter((q) => q.contextIds.includes(ctx.id)).map((q) => q.number);
  }
  for (const ctx of contexts) {
    if (ctx.kind !== 'boundary' && ctx.kind !== 'page-text' && ctx.appliesTo.length === 0)
      problems.push(`Kontext ${ctx.id} (strana ${ctx.page}) nemá určený rozsah otázek.`);
  }
  for (const q of questions) {
    for (const id of q.contextIds) {
      const c = contexts.find((x) => x.id === id);
      for (const r of c?.reasons ?? []) if (!q.reasons.includes(r)) q.reasons.push(r);
    }
  }

  // Kontrola číslování.
  const numbers = questions.map((q) => q.number);
  const sorted = [...numbers].sort((a, b) => a - b);
  sorted.forEach((n, i) => {
    if (n !== i + 1) {
      problems.push(`Číslování otázek není souvislé 1…N (nalezeno ${n} na pozici ${i + 1}).`);
    }
  });
  if (new Set(numbers).size !== numbers.length) problems.push('Některé číslo otázky se opakuje.');
  if (problems.some((p) => p.startsWith('Číslování')))
    questions.forEach((q) => {
      q.reasons.push('number-sequence');
      q.ownReasons.push('number-sequence');
    });
  questions.sort((a, b) => a.number - b.number);
  return { pages, cover, questions, contexts, problems };
}

export type { FilledShape };
