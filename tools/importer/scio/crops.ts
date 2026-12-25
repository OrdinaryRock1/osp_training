import type { InkGrid } from './inkgrid';
import type { Rect } from './figures';
import type { RedrawSpec } from './redraw';
import type { Box, LayoutPage, StrokedSegment, TextRun } from './layout';
import {
  buildLines,
  findFrames,
  framedAreaRules,
  hasVaryingIndent,
  PARAGRAPH_MARKER,
  isParagraphGap,
  splitParagraphs,
  inlinesFor,
  rulesOf,
  runsIn,
  type Line,
  type Paragraph,
  type Rule,
  CHOICE_LABEL_LINE,
  continuesNumberedItem,
} from './structure';

/**
 * Obecná pravidla pro výřezy ze zdrojového PDF (matematika, grafy, tabulky, obrázky). Žádná
 * pravidla nezávisí na čísle otázky ani na souřadnicích zadaných pro konkrétní test: vše se
 * odvozuje z textových běhů, čar a vykreslených pixelů stránky.
 *
 *  - Běžný text zůstává textem; do výřezu jde jen odstavec se vzorcem, tabulka, graf nebo obrázek.
 *  - Možnosti se vzorcem nebo obrázkem se vyřezávají jednotně (všechny možnosti otázky), vždy bez
 *    návěští (A)–(D) a bez rámečku odpovědi.
 *  - Rámeček odpovědi je uzavřený obdélník z čar v oblasti možností; jeho hrany se ve výřezu
 *    zabílí (masky). Zlomkové čáry a ohraničení tabulek (mimo oblast možností) zůstávají.
 */

export interface CropSpec {
  role: 'stem' | 'option' | 'context';
  page: number;
  /** Oblast, ve které leží zamýšlený obsah a nic jiného (body PDF, y nahoru). */
  roi: Rect;
  /** Hrany rámečku odpovědi, které se ve výřezu zabílí. */
  masks: Rect[];
  alt: string;
  label?: string;
  group?: string;
  /** Výřez obsahuje tabulku (uzavřené buňky). */
  table?: boolean;
  /** Výřez obsahuje tučné písmo (u možnosti = možné označení odpovědi). */
  bold?: boolean;
  /** Svislá čára podél kraje výrazu je v PDF znakem (např. absolutní hodnota „|x|“). */
  barGlyph?: boolean;
  /** Oblast obsahuje graf nebo obrázek (jeho čáry nejsou zbytek rámečku). */
  graphic?: boolean;
  /**
   * Zadání nebo kontext obsahuje nakreslenou svislou čáru, která není znakem v PDF ani částí tabulky
   * či grafu (možný zbytek rámečku nebo ručně kreslená absolutní hodnota): výřez se nepoužije.
   */
  drawnBar?: boolean;
  /**
   * Výraz se nevyřezává, ale kreslí znovu z dat PDF (netučně, bez rámečku): používá se u všech
   * možností otázky, má-li výraz některé z nich tučné písmo.
   */
  redraw?: { spec: RedrawSpec; canvas: Rect };
  /**
   * Totéž jako záloha u možností bez tučného písma: most ji použije, když jsou stejné znaky v hotových
   * výřezech různě silné (viz `verify/glyphWeight.ts`).
   */
  redrawFallback?: { spec: RedrawSpec; canvas: Rect };
  /** Textové běhy možnosti (pro měření síly tahů). */
  glyphRuns?: TextRun[];
}

export type StemUnit =
  | { kind: 'text'; paragraph: Paragraph; align: 'left' | 'center'; indent: number }
  | { kind: 'crop'; crop: CropSpec };

export interface QuestionPlan {
  stem: StemUnit[];
  /** Možnosti jako výřezy (po skupinách); `null` = možnosti jsou text a berou se z rozboru. */
  optionCrops: Array<Array<CropSpec & { label: string }>> | null;
  /** Levý okraj textu otázky (body PDF); výřezy se odsazují vůči němu. */
  textLeft: number;
  problems: string[];
}

const SIZE_UP = 0.85;
const SIZE_DOWN = 0.28;
/** Nejmenší výška bílého pásma, které odděluje dvě části obsahu. */
const MIN_GAP = 0.5;
const BAR_EDGE = 2.5;
/** Běhy možností, jejichž velikost se liší nejvýš o tolik, jsou totéž písmo (ne index). */
const SAME_SIZE_TOLERANCE = 0.12;

const lineTop = (l: Line) => Math.max(...l.runs.map((r) => r.y + r.size * SIZE_UP));
const lineBottom = (l: Line) => Math.min(...l.runs.map((r) => r.y - r.size * SIZE_DOWN));

const unionRect = (rects: Rect[]): Rect => ({
  x0: Math.min(...rects.map((r) => r.x0)),
  y0: Math.min(...rects.map((r) => r.y0)),
  x1: Math.max(...rects.map((r) => r.x1)),
  y1: Math.max(...rects.map((r) => r.y1)),
});
const overlapsV = (a: Rect, b: Rect, tol = 0) => a.y0 < b.y1 + tol && a.y1 > b.y0 - tol;
const overlaps = (a: Rect, b: Rect, tol = 0) =>
  a.x0 < b.x1 + tol && a.x1 > b.x0 - tol && overlapsV(a, b, tol);
const strokeRect = (s: StrokedSegment): Rect => ({
  x0: Math.min(s.x0, s.x1),
  x1: Math.max(s.x0, s.x1),
  y0: Math.min(s.y0, s.y1),
  y1: Math.max(s.y0, s.y1),
});
const ruleRect = (r: Rule, half = 0.8, extend = 0.6): Rect =>
  r.orientation === 'h'
    ? { x0: r.from - extend, x1: r.to + extend, y0: r.at - half, y1: r.at + half }
    : { x0: r.at - half, x1: r.at + half, y0: r.from - extend, y1: r.to + extend };

interface Graphic {
  rect: Rect;
}

/** Přibližný obdélník glyfů běhu (pro zjištění, zda maska zasahuje do písma). */
const glyphRect = (r: TextRun): Rect => {
  const t = r.str.trim();
  const tall = /[^acemnorsuvwxz\s.,:;=+\-−·×<>]/u.test(t);
  const deep = /[gjpqy,;()[\]{}|]/u.test(t);
  return {
    x0: r.x,
    x1: r.x + r.w,
    y0: r.y - (deep ? 0.25 : 0.02) * r.size,
    y1: r.y + (tall ? 0.72 : 0.48) * r.size,
  };
};

function shifted(lines: Line[]): boolean {
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1]!;
    const b = lines[i]!;
    const overlap = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
    // Řádek posunutý o méně než velikost písma (horní/dolní index, čitatel) není další řádek textu.
    if (a.y - b.y < 1.0 * Math.max(a.size, b.size) && overlap > 0) return true;
  }
  return false;
}

interface Ctx {
  page: LayoutPage;
  ink: InkGrid;
  area: Box;
  rules: Rule[];
  /** Uzavřené obdélníky (rámečky, buňky tabulek) na stránce. */
  frames: Box[];
}

/** Vodorovná čára přímo pod textem (podtržení), nikoli zlomková čára ani okraj tabulky. */
function underlineCandidates(rules: Rule[], runs: TextRun[], frameRules: Set<Rule>): Rule[] {
  const verticals = rules.filter((r) => r.orientation === 'v');
  return rules.filter((r) => {
    if (r.orientation !== 'h' || frameRules.has(r)) return false;
    if (r.to - r.from > 400) return false;
    if (
      verticals.some(
        (v) =>
          v.from - 1.5 <= r.at &&
          v.to + 1.5 >= r.at &&
          (Math.abs(v.at - r.from) < 1.5 || Math.abs(v.at - r.to) < 1.5),
      )
    )
      return false;
    const under = runs.filter(
      (t) =>
        t.str.trim() !== '' &&
        r.at >= t.y - 3.6 &&
        r.at <= t.y + 0.6 &&
        r.to > t.x &&
        r.from < t.x + t.w,
    );
    if (under.length === 0) return false;
    // Zlomková čára má pod sebou (do 2,6 b) další text; podtržení ne.
    const below = runs.some(
      (t) =>
        t.str.trim() !== '' &&
        t.y + 0.72 * t.size < r.at &&
        t.y + 0.72 * t.size > r.at - 2.6 &&
        r.to > t.x &&
        r.from < t.x + t.w,
    );
    return !below;
  });
}

function isNearWhite(hex: string): boolean {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return false;
  return [m[1]!, m[2]!, m[3]!].every((x) => parseInt(x, 16) >= 0xf0);
}

function graphicItems(
  c: Ctx,
  region: Rect,
  frameRules: Set<Rule>,
  runs: TextRun[],
): { items: Graphic[]; underlines: Rule[] } {
  const inReg = (r: Rect) =>
    r.x0 >= region.x0 - 0.5 &&
    r.x1 <= region.x1 + 0.5 &&
    r.y0 >= region.y0 - 0.3 &&
    r.y1 <= region.y1 + 0.3;
  const underlines = underlineCandidates(
    c.rules.filter((r) => inReg(ruleRect(r, 0.5, 0))),
    runs,
    frameRules,
  );
  const items: Graphic[] = [];
  for (const b of c.page.images) if (inReg(b)) items.push({ rect: b });
  for (const f of c.page.fills) {
    if (!inReg(f.box)) continue;
    const w = f.box.x1 - f.box.x0;
    const h = f.box.y1 - f.box.y0;
    const thin = (f.rect && h < 1.6 && w >= 4) || (f.rect && w < 1.6 && h >= 4);
    if (thin) continue; // čáry se berou přes `rules`
    if (isNearWhite(f.color)) continue; // bílé pozadí nic nekreslí
    items.push({ rect: f.box });
  }
  for (const r of c.rules) {
    const rr = ruleRect(r, 0.5, 0);
    if (!inReg(rr) || underlines.includes(r) || frameRules.has(r)) continue;
    items.push({ rect: rr });
  }
  for (const s of c.page.strokes) {
    const sr = strokeRect(s);
    if (!inReg(sr)) continue;
    const horizontal = Math.abs(s.y0 - s.y1) < 0.3;
    const vertical = Math.abs(s.x0 - s.x1) < 0.3;
    if (horizontal || vertical) continue; // už v `rules`
    items.push({ rect: sr });
  }
  return { items, underlines };
}

function clusterGraphics(items: Graphic[], gap = 3): Rect[] {
  const clusters: Rect[] = [];
  for (const it of items) {
    let merged = { ...it.rect };
    for (let i = clusters.length - 1; i >= 0; i--) {
      if (overlaps(clusters[i]!, merged, gap)) {
        merged = unionRect([clusters[i]!, merged]);
        clusters.splice(i, 1);
      }
    }
    clusters.push(merged);
  }
  // sloučení řetězením (nově sloučené shluky se mohou dotýkat dalších)
  let changed = true;
  while (changed) {
    changed = false;
    outer: for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        if (overlaps(clusters[i]!, clusters[j]!, gap)) {
          clusters[i] = unionRect([clusters[i]!, clusters[j]!]);
          clusters.splice(j, 1);
          changed = true;
          break outer;
        }
      }
    }
  }
  return clusters;
}

/**
 * Prvky skutečné grafiky na stránce: obrázek, křivka s výplní, šikmá čára. Čára, která s některým
 * z nich sousedí (do 3 b), je jeho součástí; jiné čáry v téže oblasti tím omluvené nejsou.
 */
function graphicElements(page: LayoutPage, areaFills = false): Rect[] {
  return [
    ...page.images,
    ...page.fills
      .filter(
        (f) =>
          !isNearWhite(f.color) &&
          (!f.rect || (areaFills && f.box.y1 - f.box.y0 >= 1.6 && f.box.x1 - f.box.x0 >= 1.6)),
      )
      .map((f) => f.box),
    ...page.strokes
      .filter((st) => Math.abs(st.y0 - st.y1) >= 0.3 && Math.abs(st.x0 - st.x1) >= 0.3)
      .map((st) => strokeRect(st)),
  ];
}

const touchesGraphic = (elements: Rect[], ru: Rule): boolean =>
  elements.some((e) => overlaps(e, ruleRect(ru, 0.5, 0), 3));

/**
 * Svislá čára v oblasti, která není znakem (např. absolutní hodnota), ani částí tabulky či grafu.
 * Znak „|“ v textu nic neomlouvá: je to text, ne čára, a nakreslená čára vedle něj je pořád nakreslená.
 * Tabulka a graf: čára se dotýká vodorovné čáry, nebo sousedí s obrázkem, křivkou či šikmou čárou.
 * Svislá dělicí čára sloupců přesahuje oblast na obou koncích a k obsahu nepatří.
 * Je-li `allowPairs` (zadání a kontext, ne možnosti), projde dvojice čar absolutní hodnoty.
 */
function hasDrawnVerticalBar(
  page: LayoutPage,
  rules: Rule[],
  roi: Rect,
  ignored: Set<Rule>,
  allowPairs = false,
): boolean {
  const graphics = graphicElements(page);
  const horizontals = rules.filter((r) => r.orientation === 'h');
  // Okraj šedého podkladu (instrukce, společný text) je výplň, ne nakreslená čára.
  const backgrounds = page.fills.filter(
    (f) => f.rect && !isNearWhite(f.color) && f.box.x1 - f.box.x0 >= 20 && f.box.y1 - f.box.y0 >= 6,
  );
  const onBackground = (ru: Rule) =>
    backgrounds.some(
      (b) =>
        b.box.x0 - 1.5 <= ru.at &&
        b.box.x1 + 1.5 >= ru.at &&
        b.box.y0 - 1.5 <= ru.from &&
        b.box.y1 + 1.5 >= ru.to,
    );
  const flagged = rules.filter(
    (ru) =>
      ru.orientation === 'v' &&
      !ignored.has(ru) &&
      !onBackground(ru) &&
      !touchesGraphic(graphics, ru) &&
      overlaps(ruleRect(ru, 0.5, 0), roi) &&
      !(ru.from < roi.y0 - 3 && ru.to > roi.y1 + 3) &&
      !horizontals.some(
        (h) =>
          h.from - 1.5 <= ru.at &&
          h.to + 1.5 >= ru.at &&
          ru.from - 1.5 <= h.at &&
          ru.to + 1.5 >= h.at,
      ),
  );
  if (flagged.length === 0) return false;
  if (!allowPairs) return true;
  // Absolutní hodnota nakreslená dvojicí čar: stejná výška, poloha i tloušťka, uzavírají výraz
  // (mezi nimi je text) a nespojuje je vodorovná čára. Čára bez takového protějšku zůstává REVIEW.
  const paired = new Set<Rule>();
  const sorted = [...flagged].sort((a, b) => a.at - b.at);
  for (const a of sorted) {
    if (paired.has(a)) continue;
    const b = sorted.find(
      (c) =>
        c !== a &&
        !paired.has(c) &&
        c.at > a.at + 3 &&
        c.at - a.at <= 150 &&
        Math.abs(c.from - a.from) <= 0.4 &&
        Math.abs(c.to - a.to) <= 0.4 &&
        Math.abs((c.t ?? 0) - (a.t ?? 0)) <= 0.15 &&
        // mezi dvojicí nesmí být další nakreslená čára
        !flagged.some((o) => o !== a && o !== c && o.at > a.at && o.at < c.at) &&
        // uzavírá výraz: mezi čarami je text
        page.runs.some((r) => {
          const g = glyphRect(r);
          return (
            r.str.trim() !== '' &&
            g.x0 >= a.at - 0.5 &&
            g.x1 <= c.at + 0.5 &&
            g.y0 < a.to &&
            g.y1 > a.from
          );
        }) &&
        // nespojuje je vodorovná čára (tabulka, rámeček)
        !rules.some(
          (h) =>
            h.orientation === 'h' &&
            h.from <= a.at + 1.5 &&
            h.to >= c.at - 1.5 &&
            h.at >= a.from - 1.5 &&
            h.at <= a.to + 1.5,
        ),
    );
    if (b) {
      paired.add(a);
      paired.add(b);
    }
  }
  return flagged.some((ru) => !paired.has(ru));
}

function setup(page: LayoutPage, ink: InkGrid, area: Box): Ctx {
  const rules = rulesOf(page);
  return { page, ink, area, rules, frames: findFrames(rules) };
}

/** Střed nejširšího bílého pásma mezi dvěma částmi (nebo `null`). */
function cutBetween(
  c: Ctx,
  x0: number,
  x1: number,
  high: number,
  low: number,
  masks: Rect[],
): number | null {
  if (high <= low) return null;
  const bands = c.ink.bands(x0, x1, high, low, masks, MIN_GAP);
  if (bands.length === 0) return null;
  const best = bands.reduce((a, b) => (a.top - a.bottom >= b.top - b.bottom ? a : b));
  return (best.top + best.bottom) / 2;
}

const LABEL = /^\(([A-H])\)$/;

type CenteredLine = Pick<Line, 'x0' | 'x1' | 'text'>;

/**
 * Pokračování vycentrované věty: shodný střed, horní řádek bez koncové interpunkce a dolní začíná
 * slovem z malých písmen (ne proměnnou, takže podmínky „x > 0“ / „y < 0“ zůstávají zvlášť).
 * Číslem nebo závorkou smí začínat jen tehdy, když horní řádek končí slovem a dolní je věta.
 */
export function isCenteredContinuation(upper: CenteredLine, lower: CenteredLine): boolean {
  const above = upper.text.trim();
  const below = lower.text.trim();
  if (Math.abs((upper.x0 + upper.x1) / 2 - (lower.x0 + lower.x1) / 2) > 3) return false;
  if (/[.?!:;…)”"]$/u.test(above)) return false;
  if (/^\p{Ll}{2,},?\s+\p{L}{2,}/u.test(below)) return true;
  return (
    /(?:^|\s)\p{Ll}{2,}$/u.test(above) &&
    /^(?:\d+(?:,\d+)?\s*(?:%|\p{L})|\(\p{L}{2,})/u.test(below) &&
    (below.match(/\p{L}{3,}/gu)?.length ?? 0) >= 2
  );
}

/**
 * Plán otázky, kterou nelze převést jen textem: rozdělení zadání na text a výřezy a volba
 * způsobu zobrazení možností. Nikdy nic nedomýšlí; nejistota se vrací jako `problems`.
 */
export function planQuestion(page: LayoutPage, ink: InkGrid, area: Box, alt: string): QuestionPlan {
  const c = setup(page, ink, area);
  const problems: string[] = [];
  const runs = runsIn(page.runs, area, 3);
  const plan: QuestionPlan = { stem: [], optionCrops: null, textLeft: area.x0 + 11, problems };

  // --- návěští možností ---
  const labelRuns = runs
    .filter((r) => LABEL.test(r.str.trim()) && r.x <= area.x0 + 40)
    .sort((a, b) => b.y - a.y);
  if (labelRuns.length < 2) {
    problems.push('v oblasti otázky nejsou nalezena návěští možností');
    return plan;
  }
  for (let i = 1; i < labelRuns.length; i++)
    if (Math.abs(labelRuns[i]!.y - labelRuns[i - 1]!.y) < 2)
      problems.push('dvě návěští možností leží na stejném řádku');
  const letters = labelRuns.map((r) => LABEL.exec(r.str.trim())![1]!);
  const groupsOfLabels: number[][] = [];
  letters.forEach((l, i) => {
    const prev = letters[i - 1];
    if (prev && l.charCodeAt(0) === prev.charCodeAt(0) + 1)
      groupsOfLabels[groupsOfLabels.length - 1]!.push(i);
    else groupsOfLabels.push([i]);
  });
  if (groupsOfLabels.some((g) => g.length < 2)) problems.push('návěští možností nejdou po sobě');
  if (problems.length) return plan;

  const sx0 = Math.max(...labelRuns.map((r) => r.x + r.w)) + 0.3;
  const sx1 = area.x1;
  const first = labelRuns[0]!;

  // --- rámečky v oblasti možností: uzavřené obdélníky pod zadáním ---
  const optionFrames = c.frames.filter(
    (f) =>
      f.x0 >= area.x0 - 8 &&
      f.x1 <= area.x1 + 8 &&
      f.y1 <= first.y + first.size * 3.5 &&
      f.y0 >= area.y0 - 3,
  );
  // Rámeček patří možnostem, je-li svisle v oblasti, kde leží návěští (uvnitř je návěští, nebo
  // výraz do 1 řádku od návěští). Ostatní uzavřené obdélníky jsou buňky tabulky v zadání.
  const lowest = labelRuns[labelRuns.length - 1]!;
  // Spodní hrana rámečku odpovědi leží pod účařím jeho (nejvyššího) návěští; buňky tabulky v zadání
  // končí výš.
  const answerFrames = optionFrames.filter(
    (f) => f.y1 >= lowest.y - 4 * lowest.size && f.y0 <= first.y + first.size * 0.3,
  );
  const frameRuleSet = framedAreaRules(c.rules, answerFrames);
  const masks: Rect[] = [...frameRuleSet].map((r) => ruleRect(r));

  // --- hranice mezi zadáním a možnostmi: bílé pásmo nad prvním výrazem ---
  // Nejširší bílé pásmo těsně nad první možností (výraz první možnosti může sahat nad její návěští).
  const topBands = ink
    .bands(sx0, sx1, first.y + first.size * 2.4, first.y - 0.2, masks, 2)
    .filter((b) => b.bottom >= first.y - 0.5 * first.size);
  const widest = topBands.length
    ? topBands.reduce((x, y) => (y.top - y.bottom >= x.top - x.bottom ? y : x))
    : null;
  const bandCut = widest ? (widest.top + widest.bottom) / 2 : first.y + first.size * 0.9;
  // Obrázek vedle prvního návěští (graf, který je vyšší než řádek) sahá nad hledané pásmo: uvnitř
  // něj by se našla mezera mezi prvky grafu. Hranice zadání pak leží těsně nad ním.
  const imageTop = page.images
    .filter(
      (b) =>
        b.x0 >= sx0 - 1 &&
        b.x1 <= area.x1 + 1 &&
        b.y0 <= first.y + 0.5 * first.size &&
        b.y1 >= first.y &&
        b.y1 <= area.y1,
    )
    .reduce<number | null>((m, b) => (m === null || b.y1 > m ? b.y1 : m), null);
  const imageCut = imageTop !== null && imageTop + 1.5 > bandCut ? imageTop + 1.5 : bandCut;
  // Hranice nesmí procházet rámečkem odpovědi (jeho horní hrana a rohy by pak zůstaly v zadání):
  // je-li rámeček těsně pod zadáním, vede hranice nad ním.
  const cutY = answerFrames
    .filter((f) => imageCut > f.y0 - 1 && imageCut < f.y1 + 1.5)
    .reduce((m, f) => Math.max(m, f.y1 + 1), imageCut);

  const blockRuns = runs.filter((r) => r.y < cutY && !LABEL.test(r.str.trim()));
  const blockLines = buildLines(blockRuns.filter((r) => r.x >= sx0 - 2));
  const stemRuns = runs.filter((r) => r.y >= cutY);

  // --- oblast možností: text, nebo výřezy? ---
  const optionRegion: Rect = { x0: area.x0, x1: area.x1, y0: area.y0, y1: cutY };
  const optGraphics = graphicItems(c, optionRegion, frameRuleSet, blockRuns);
  const optionSpecial =
    blockRuns.some((r) => r.symbol) ||
    shifted(blockLines) ||
    optGraphics.items.length > 0 ||
    blockLines.length === 0;
  if (optionSpecial) {
    if (groupsOfLabels.length > 1) {
      problems.push('dvě skupiny možností s výřezy (nadpisy skupin se neumí převést)');
    }
    const cuts: number[] = [];
    for (let k = 0; k < labelRuns.length - 1; k++) {
      const a = labelRuns[k]!;
      const b = labelRuns[k + 1]!;
      // Hranice leží v nejširším bílém pásmu mezi řádky návěští: zlomek má uvnitř (čitatel – čára –
      // jmenovatel) jen úzké mezery, mezi možnostmi je mezera širší.
      const cut = cutBetween(c, sx0, sx1, a.y, b.y, masks);
      if (cut === null) {
        problems.push('mezi dvěma možnostmi není bílé místo, výřezy nejdou oddělit');
        cuts.push((a.y + b.y) / 2);
      } else cuts.push(cut);
    }
    const crops: Array<CropSpec & { label: string }> = [];
    const insides: TextRun[][] = [];
    labelRuns.forEach((_lr, k) => {
      const top = k === 0 ? cutY : cuts[k - 1]!;
      const bottom = k === labelRuns.length - 1 ? area.y0 + 1 : cuts[k]!;
      const roi: Rect = { x0: sx0, x1: sx1, y0: bottom, y1: top };
      const ownMasks = masks.filter((m) =>
        overlaps(m, { ...roi, x0: roi.x0 - 2, x1: roi.x1 + 2, y0: roi.y0 - 2, y1: roi.y1 + 2 }),
      );
      const inside = blockRuns.filter((r) => overlaps(glyphRect(r), roi));
      for (const m of ownMasks)
        if (
          inside.some((r) =>
            overlaps(glyphRect(r), {
              x0: m.x0 + 0.3,
              x1: m.x1 - 0.3,
              y0: m.y0 + 0.3,
              y1: m.y1 - 0.3,
            }),
          )
        )
          problems.push('rámeček u jedné z možností se dotýká textu, nelze jej bezpečně odstranit');
      insides.push(inside);
      const barGlyph = inside.some((r) => /[|‖∣]/u.test(r.str));
      const graphic =
        page.images.some((b) => overlaps(b, roi)) ||
        page.strokes.some(
          (st) =>
            overlaps(strokeRect(st), roi) &&
            Math.abs(st.y0 - st.y1) >= 0.3 &&
            Math.abs(st.x0 - st.x1) >= 0.3,
        ) ||
        page.fills.some(
          (f) =>
            overlaps(f.box, roi) &&
            !isNearWhite(f.color) &&
            !(f.rect && (f.box.y1 - f.box.y0 < 1.6 || f.box.x1 - f.box.x0 < 1.6)),
        );
      // Nakreslená svislá čára u výrazu, která není částí grafu ani zamaskovaným rámečkem, je podezřelý
      // zbytek rámečku odpovědi: výřez se nepoužije. Znak „|“ v textu čáru nenahrazuje ani neomlouvá.
      const optionGraphics = graphicElements(page, true);
      if (
        c.rules.some(
          (ru) =>
            ru.orientation === 'v' &&
            !frameRuleSet.has(ru) &&
            !touchesGraphic(optionGraphics, ru) &&
            overlaps(ruleRect(ru, 0.5, 0), roi),
        )
      )
        problems.push(
          'u jedné z možností je nakreslená svislá čára, která není znakem ani částí grafu',
        );
      crops.push({
        role: 'option',
        page: page.page,
        roi,
        barGlyph,
        graphic,
        masks: ownMasks,
        alt: `${alt}: možnost ${letters[k]}`,
        label: letters[k]!,
        group: `g${groupsOfLabels.findIndex((g) => g.includes(k)) + 1}`,
        bold: inside.some((r) => r.bold && r.str.trim() !== ''),
        glyphRuns: inside,
      });
    });
    // Tučné písmo ve výrazu některé možnosti (označení odpovědi): všechny možnosti se vykreslí znovu
    // z dat PDF stejným netučným písmem a bez rámečku. Nejde-li to (graf, nezobrazitelné znaky), zůstává
    // tučné písmo důvodem, proč se výřez nepoužije.
    const anyBold = crops.some((cr) => cr.bold);
    {
      const redrawable =
        crops.every((cr) => !cr.graphic) &&
        insides.every((rs) => !rs.some((r) => /[\uE000-\uF8FF]/u.test(r.str)));
      if (redrawable) {
        const canvasX0 = sx0 - 4;
        const canvasX1 = sx1 + 4;
        // Zlomková čára má výraz nad sebou i pod sebou; jiná čára v oblasti je zbytek rámečku.
        const isBar = (ru: Rule, rs: TextRun[]) =>
          ru.orientation === 'h' &&
          rs.some(
            (r) => r.y > ru.at && r.y < ru.at + 1.4 * r.size && r.x < ru.to && r.x + r.w > ru.from,
          ) &&
          rs.some(
            (r) =>
              r.y + 0.72 * r.size < ru.at &&
              r.y + 0.72 * r.size > ru.at - 14 &&
              r.x < ru.to &&
              r.x + r.w > ru.from,
          );
        const inRoi = crops.map((cr) =>
          c.rules.filter((ru) => !frameRuleSet.has(ru) && overlaps(ruleRect(ru, 0.5, 0), cr.roi)),
        );
        const barRules = inRoi.map((rs, k) => rs.filter((ru) => isBar(ru, insides[k]!)));
        const strayRule = inRoi.some((rs, k) => rs.some((ru) => !barRules[k]!.includes(ru)));
        if (anyBold && strayRule)
          problems.push('v oblasti možností je čára, která není zlomkovou čárou (zbytek rámečku)');
        const ts = barRules
          .flat()
          .map((ru) => ru.t ?? 0.5)
          .sort((a, b) => a - b);
        const t = ts.length ? ts[Math.floor(ts.length / 2)]! : 0.5;
        // Drobné rozdíly velikosti písma mezi možnostmi by hinting změnil na různě silné čáry.
        const sizes = insides
          .flat()
          .filter((r) => r.str.trim() !== '')
          .map((r) => r.size)
          .sort((a, b) => a - b);
        const common = sizes[Math.floor(sizes.length / 2)] ?? 0;
        const evenSize = (size: number) =>
          Math.abs(size - common) <= SAME_SIZE_TOLERANCE * common ? common : size;
        crops.forEach((cr, k) => {
          const redraw = {
            canvas: { x0: canvasX0, x1: canvasX1, y0: cr.roi.y0 - 4, y1: cr.roi.y1 + 4 },
            spec: {
              runs: insides[k]!.filter((r) => r.str.trim() !== '').map((r) => ({
                str: r.str,
                x: r.x,
                y: r.y,
                w: r.w,
                size: evenSize(r.size),
                italic: r.italic,
              })),
              rules: barRules[k]!.map((ru) => ({
                orientation: 'h' as const,
                at: ru.at,
                from: ru.from,
                to: ru.to,
                t,
              })),
            },
          };
          if (anyBold) {
            cr.redraw = redraw;
            cr.bold = false;
          } else if (!strayRule) cr.redrawFallback = redraw;
        });
      }
    }
    plan.optionCrops = groupsOfLabels.map((g) => g.map((i) => crops[i]!));
  }

  // --- zadání: odstavce textu a výřezy ---
  // Horní okraj oblasti je spodní hrana šedého záhlaví s číslem otázky; to není obsah.
  const top = area.y1 - BAR_EDGE;
  const stemRegion: Rect = { x0: area.x0, x1: area.x1, y0: cutY, y1: top };
  const stemGraphics = graphicItems(c, stemRegion, frameRuleSet, stemRuns);
  const clusters = clusterGraphics(stemGraphics.items);
  const lines = buildLines(stemRuns);
  const baseX = lines.length ? Math.min(...lines.map((l) => l.x0)) : area.x0;
  plan.textLeft = Math.min(baseX, ...labelRuns.map((r) => r.x));
  interface Unit {
    kind: 'text' | 'figure';
    lines: Line[];
    rect: Rect;
    table: boolean;
    align?: 'left' | 'center';
    indent?: number;
  }
  const rectOf = (ls: Line[]): Rect => ({
    x0: Math.min(...ls.map((l) => l.x0)),
    x1: Math.max(...ls.map((l) => l.x1)),
    y0: Math.min(...ls.map(lineBottom)),
    y1: Math.max(...ls.map(lineTop)),
  });
  // Řádky se vzorcem (zvláštní písmo, posunuté řádky) a běžné řádky.
  const special = lines.map((l, i) => {
    if (l.runs.some((r) => r.symbol)) return true;
    const near = [lines[i - 1], lines[i + 1]].filter((x): x is Line => !!x);
    return near.some((n) => shifted(n.y > l.y ? [n, l] : [l, n]));
  });
  const gapOf = (i: number) => lines[i]!.y - lines[i + 1]!.y;
  const plainGaps: number[] = [];
  for (let i = 0; i + 1 < lines.length; i++)
    if (!special[i] && !special[i + 1]) plainGaps.push(gapOf(i));
  plainGaps.sort((x, y) => x - y);
  const pitch = plainGaps.length
    ? plainGaps[Math.floor((plainGaps.length - 1) / 2)]!
    : 1.25 * Math.max(...lines.map((l) => l.size), 10);
  // Odstavce: souvislé úseky běžných řádků dělené větší mezerou; úsek řádků se vzorcem je jedna jednotka.
  const blocks: Array<{ lines: Line[]; special: boolean }> = [];
  lines.forEach((l, i) => {
    const last = blocks[blocks.length - 1];
    const lastLine = last?.lines[last.lines.length - 1];
    const sameKind = last && last.special === special[i];
    const bigGap = lastLine ? isParagraphGap(lastLine.y - l.y, pitch) : false;
    // Odrážka a „Tvrzení (n)“ začínají odstavec i bez větší mezery.
    const marker = !special[i] && (PARAGRAPH_MARKER.test(l.text) || CHOICE_LABEL_LINE.test(l.text));
    // Řádkování se odhaduje i z řádků v tabulce; vycentrovaná věta se proto nedělí jen kvůli mezeře.
    const wrapped = !!lastLine && isCenteredContinuation(lastLine, l);
    if (last && sameKind && !(bigGap && !special[i] && !wrapped) && !marker) last.lines.push(l);
    else blocks.push({ lines: [l], special: special[i]! });
  });
  // Vzorec uvnitř odstavce (bez bílé mezery nad a pod) = nelze spolehlivě oddělit: celý odstavec do výřezu.
  // Mezera se zjišťuje z pixelů stránky (horní index sahá nad řádek, závorky jsou vyšší než písmo).
  const gapPt = 2.0;
  const separated = (upper: Line, lower: Line) =>
    upper.y > lower.y + 0.72 * lower.size
      ? ink.bands(area.x0, area.x1, upper.y, lower.y + 0.72 * lower.size, [], gapPt).length > 0
      : false;
  // Věta pokračuje na dalším řádku (předchozí řádek nekončí větnou interpunkcí a další začíná
  // malým písmenem): řádky patří k témuž odstavci, i když mezi nimi je bílá mezera.
  const continues = (upper: Line, lower: Line) =>
    !/[.?!:;…)”"]\s*$/u.test(upper.text.trim()) && /^\p{Ll}/u.test(lower.text.trim());
  blocks.forEach((b, bi) => {
    if (!b.special) return;
    const prev = blocks[bi - 1];
    const next = blocks[bi + 1];
    if (prev && !prev.special) {
      const up = prev.lines[prev.lines.length - 1]!;
      if (!separated(up, b.lines[0]!) || continues(up, b.lines[0]!)) prev.special = true;
    }
    if (next && !next.special) {
      const down = b.lines[b.lines.length - 1]!;
      if (!separated(down, next.lines[0]!) || continues(down, next.lines[0]!)) next.special = true;
    }
  });
  const rightMax = lines.length ? Math.max(...lines.map((l) => l.x1)) : area.x1;
  const centerX = (baseX + rightMax) / 2;
  /** Číslovaná tvrzení, která by krátký řádek jinak rozdělil; jejich předsazení je v pořádku. */
  const joinedItems = new Set<Line[]>();
  const alignOf = (ls: Line[]): { align: 'left' | 'center'; indent: number } | null => {
    if (ls.some((l, i) => i < ls.length - 1 && /\w-$/.test(l.text))) return null;
    // Řádek se značkou odstavce (odrážka, „Tvrzení (n)“, „n)“) je odsazená položka, nikdy ne vycentrovaný text.
    const centered =
      !PARAGRAPH_MARKER.test(ls[0]!.text) &&
      ls.every((l) => Math.abs((l.x0 + l.x1) / 2 - centerX) <= 3);
    if (centered && (ls.length > 1 || ls[0]!.x0 > baseX + 6)) return { align: 'center', indent: 0 };
    const hanging = joinedItems.has(ls);
    if (!hanging && hasVaryingIndent(ls)) return null;
    const indent = ls[0]!.x0 - baseX;
    if (hanging) return { align: 'left', indent: indent <= 4 ? 0 : indent };
    if (indent <= 4) return { align: 'left', indent: 0 };
    // celý blok odsazen shodně (jinak by šlo o seznam s předsazením: výřez)
    const full = ls.filter((l) => l.x1 - l.x0 >= 0.5 * Math.max(...ls.map((m) => m.x1 - m.x0)));
    return full.every((l) => Math.abs(l.x0 - ls[0]!.x0) <= 2) ? { align: 'left', indent } : null;
  };
  // Nezarovnaný (krátký) řádek ukončuje odstavec: odstavce jsou zarovnané do bloku, takže řádek,
  // který nedosahuje k pravému okraji, je poslední. Vycentrované bloky se nedělí.
  const expanded: typeof blocks = [];
  for (const b of blocks) {
    const centered =
      !b.special &&
      !PARAGRAPH_MARKER.test(b.lines[0]!.text) &&
      b.lines.every((l) => Math.abs((l.x0 + l.x1) / 2 - centerX) <= 3);
    if (b.special || b.lines.length < 2) {
      expanded.push(b);
      continue;
    }
    // Vycentrované řádky: krátký řádek, za který by se další slovo ještě vešlo, ukončuje odstavec.
    if (centered) {
      for (const part of splitParagraphs(b.lines)) expanded.push({ lines: part, special: false });
      continue;
    }
    let cur: Line[] = [];
    for (const [i, l] of b.lines.entries()) {
      cur.push(l);
      if (l.x1 < rightMax - 14) {
        const next = b.lines[i + 1];
        if (next && continuesNumberedItem(cur, next)) {
          joinedItems.add(cur);
          continue;
        }
        expanded.push({ lines: cur, special: false });
        cur = [];
      }
    }
    if (cur.length) expanded.push({ lines: cur, special: false });
  }
  let units: Unit[] = expanded.map((b) => {
    const al = b.special ? null : alignOf(b.lines);
    const unit: Unit = {
      kind: al ? 'text' : 'figure',
      lines: b.lines,
      rect: rectOf(b.lines),
      table: false,
      ...(al ?? {}),
    };
    return unit;
  });
  for (const g of clusters) {
    const table = c.frames.some((f) => overlaps(f, g, 0.5) && !answerFrames.includes(f));
    units.push({ kind: 'figure', lines: [], rect: g, table });
  }
  // Odstavec, který se svisle překrývá s grafikou, je součástí obrázku (např. text v buňkách).
  let changed = true;
  while (changed) {
    changed = false;
    for (const u of units) {
      if (u.kind === 'figure') continue;
      if (
        units.some(
          (v) =>
            v !== u &&
            v.kind === 'figure' &&
            overlapsV(u.rect, v.rect, 1.5) &&
            v.lines.length === 0,
        )
      ) {
        u.kind = 'figure';
        changed = true;
      }
    }
  }
  units.sort((a, b) => b.rect.y1 - a.rect.y1);
  // sousedící obrázkové jednotky se spojí do jednoho výřezu
  const merged: Unit[] = [];
  for (const u of units) {
    const last = merged[merged.length - 1];
    if (last && last.kind === 'figure' && u.kind === 'figure' && overlapsV(last.rect, u.rect, 3)) {
      last.rect = unionRect([last.rect, u.rect]);
      last.lines = [...last.lines, ...u.lines];
      last.table = last.table || u.table;
    } else merged.push({ ...u });
  }
  units = merged;

  const stemUnderlines: StrokedSegment[] = stemGraphics.underlines.map((r) => ({
    x0: r.from,
    x1: r.to,
    y0: r.at,
    y1: r.at,
    width: 0.5,
    dashed: false,
  }));
  units.forEach((u, i) => {
    if (u.kind === 'text') {
      const paragraph = inlinesFor(u.lines, stemUnderlines, true);
      if (paragraph.length)
        plan.stem.push({
          kind: 'text',
          paragraph,
          align: u.align ?? 'left',
          indent: u.indent ?? 0,
        });
      return;
    }
    const above = units[i - 1];
    const below = units[i + 1];
    const topCut = above
      ? cutBetween(c, area.x0, area.x1, above.rect.y0 + 3, u.rect.y1 - 0.5, [])
      : null;
    const bottomCut = below
      ? cutBetween(c, area.x0, area.x1, u.rect.y0 + 0.5, below.rect.y1 - 3, [])
      : null;
    if (above && topCut === null) problems.push('mezi částí zadání a výřezem není bílé místo');
    if (below && bottomCut === null)
      problems.push('mezi výřezem a další částí zadání není bílé místo');
    const roi: Rect = {
      x0: area.x0,
      x1: area.x1,
      y1: topCut ?? top,
      y0: bottomCut ?? cutY,
    };
    plan.stem.push({
      kind: 'crop',
      crop: {
        role: 'stem',
        page: page.page,
        roi,
        // Horní hrana rámečku první možnosti může zasahovat do spodního okraje zadání.
        masks: masks.filter((m) => overlaps(m, roi)),
        alt: `${alt}: zadání`,
        table: u.table,
        drawnBar: hasDrawnVerticalBar(page, c.rules, roi, frameRuleSet, true),
      },
    });
  });
  return plan;
}

/** Výřez celého kontextu (instrukce, společný text s grafem nebo tabulkou). */
export function planContext(
  page: LayoutPage,
  area: Box,
  graphicArea: Box | undefined,
  alt: string,
): CropSpec {
  if (!graphicArea) return { role: 'context', page: page.page, roi: { ...area }, masks: [], alt };
  // `graphicArea` je jen oblast, kde se hledá grafika (od textu až k další překážce, přes celou
  // šířku strany). Oblast výřezu tvoří text a grafika, která leží celá uvnitř hledané oblasti;
  // čáry přesahující její hranici (svislá dělicí čára sloupců otázek) k ní nepatří.
  const c: Ctx = { page, ink: null as unknown as InkGrid, area, rules: rulesOf(page), frames: [] };
  const { items } = graphicItems(c, graphicArea, new Set(), []);
  const roi = unionRect([area, ...items.map((i) => i.rect)]);
  return {
    role: 'context',
    page: page.page,
    roi,
    masks: [],
    alt,
    drawnBar: hasDrawnVerticalBar(page, c.rules, roi, new Set(), true),
  };
}

// ---------- určení přesných hranic výřezů z pixelů ----------

export interface CropGeometry {
  /** Skutečně vyřezávaná oblast (obsah + okraj). */
  region: Rect;
  /** Ohraničení samotného obsahu (bez okraje a bez zamaskovaných čar). */
  ink: Rect;
  pad: number;
}

export const PAD = 1.5;
const MIN_PAD = 0.7;

/**
 * Z oblasti zájmu (`roi`) určí přesný výřez: ohraničení obsahu + stejný okraj. Okraj nesmí
 * zasahovat do cizího obsahu (zmenší se až na `MIN_PAD`, jinak chyba). Sada výřezů (všechny
 * možnosti jedné otázky) má stejný okraj a společný levý okraj, takže zůstává stejné měřítko,
 * odsazení i zarovnání.
 */
export function finalizeCrops(
  ink: InkGrid,
  specs: CropSpec[],
  { common }: { common: boolean },
): Array<CropGeometry | { problem: string }> {
  const bodies = specs.map((s) => ink.bbox(s.roi, s.masks));
  const problems: Array<string | null> = specs.map((s, i) => {
    if (!bodies[i]) return `výřez „${s.alt}“ je prázdný`;
    // Obsah, který se dotýká hranice oblasti zájmu, by byl útržek (oblast zájmu je omezená
    // bílými pásmy, takže se sem nic dostat nemá).
    // Zbytek rámečku odpovědi (např. dvě strany, které se nezamaskovaly) by prozradil označení.
    // Dvojice svislých čar po stranách (absolutní hodnota) je běžný zápis, jedna čára ne.
    if (s.role === 'option') {
      const sides = ink.edgeLines(s.roi, s.masks);
      // Svislá čára podél kraje se připouští jen jako znak v PDF (absolutní hodnota) nebo jako část grafu.
      const allowed = (side: string) =>
        (side === 'left' || side === 'right') && (s.barGlyph || s.graphic);
      if (sides.some((side) => !allowed(side)))
        return 've výřezu možnosti je zbytek rámečku odpovědi (přímka podél kraje obsahu)';
    }
    if (s.role !== 'option' && s.drawnBar)
      return 'v zadání nebo kontextu je nakreslená svislá čára, která není znakem ani částí tabulky nebo grafu';
    if (s.role !== 'context' && ink.touchesBorder(s.roi, s.masks))
      return `obsah výřezu „${s.alt}“ zasahuje přes hranici oblasti (možná useknutý)`;
    return null;
  });
  const fits = (pad: number, x0Override: number | null) =>
    specs.map((s, i) => {
      const b = bodies[i];
      if (!b) return false;
      const region: Rect = {
        x0: (x0Override ?? b.x0) - pad,
        x1: b.x1 + pad,
        y0: b.y0 - pad,
        y1: b.y1 + pad,
      };
      const seen = ink.bbox(region, s.masks);
      return (
        !!seen &&
        Math.abs(seen.x0 - b.x0) < 0.4 &&
        Math.abs(seen.x1 - b.x1) < 0.4 &&
        Math.abs(seen.y0 - b.y0) < 0.4 &&
        Math.abs(seen.y1 - b.y1) < 0.4
      );
    });
  const sharedX0 = common
    ? Math.min(...bodies.filter((b): b is Rect => !!b).map((b) => b.x0))
    : null;
  const pads = [PAD, 1.1, 0.9, MIN_PAD];
  const result: Array<CropGeometry | { problem: string }> = [];
  const choose = (idx: number[]) => {
    for (const pad of pads) {
      const ok = fits(pad, sharedX0);
      if (idx.every((i) => ok[i] || problems[i])) return pad;
    }
    return null;
  };
  const all = specs.map((_, i) => i);
  const groups = common ? [all] : all.map((i) => [i]);
  for (const g of groups) {
    const pad = choose(g);
    for (const i of g) {
      const b = bodies[i];
      if (problems[i] || !b) {
        result[i] = { problem: problems[i] ?? 'prázdný výřez' };
        continue;
      }
      if (pad === null) {
        result[i] = { problem: `okraj výřezu „${specs[i]!.alt}“ zasahuje do cizího obsahu` };
        continue;
      }
      result[i] = {
        region: {
          x0: (sharedX0 ?? b.x0) - pad,
          x1: b.x1 + pad,
          y0: b.y0 - pad,
          y1: b.y1 + pad,
        },
        ink: b,
        pad,
      };
    }
  }
  return result;
}
