import type { Finding } from './checks';
import type { PPage, PWord } from './poppler';
import { canon, stripWs } from './source';
import type { TopBox } from './sourceFormat';

/**
 * Začátky odstavců proti PDF. `pdftotext -bbox-layout` slova s polohou se složí do řádků a řádek,
 * který v PDF začíná nový odstavec, musí začínat nový odstavec i v HTML obrázku otázky. Nový odstavec
 * začíná řádek, který
 *  - začíná odrážkou („•“), „Tvrzení (n)“, „(n)“ nebo „n)“, nebo
 *  - následuje po větší mezeře mezi řádky (mezera za odstavcem je o ≈2,5 b větší než řádkování), nebo
 *  - následuje po zkráceném řádku, za nějž by se první slovo dalšího řádku ještě vešlo (běžné
 *    zalomení uvnitř odstavce to není: slovo se nevešlo, proto je na dalším řádku).
 * Pravý okraj je nejdelší řádek oblasti, takže se zalomení způsobené šířkou sloupce nikdy neočekává
 * jako odstavec; nejistý případ se nehlásí.
 */

export const MARKER = /^(?:[•·▪■◦●○‣⁃]|Tvrzení\(\d+\)|\(\d{1,2}\)|\d{1,2}\))/u;
/** Volné místo na konci zkráceného řádku v násobcích velikosti písma. */
export const SHORT_FACTOR = 4.5;
/** Stejný práh jako při tvorbě odstavců (structure.ts): poměr k typické mezeře a minimální rozdíl v bodech. */
export const GAP_FACTOR = 1.17;
export const GAP_MIN_EXTRA = 1.5;

export interface PLine {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** Účaří řádku: medián dolních hran slov (nezávislý na ojedinělém slově jiného písma). */
  base: number;
  text: string;
  words: PWord[];
}

const cy = (w: { y0: number; y1: number }) => (w.y0 + w.y1) / 2;

/** Slova v oblasti (středem), seskupená do řádků shora dolů; slova ve výřezech se vynechají. */
export function linesIn(page: PPage, area: TopBox, excluded: TopBox[]): PLine[] {
  const inBox = (b: TopBox, w: PWord) =>
    (w.x0 + w.x1) / 2 >= b.x0 && (w.x0 + w.x1) / 2 <= b.x1 && cy(w) >= b.y0 && cy(w) <= b.y1;
  const words = page.words
    .filter((w) => w.text.trim() !== '' && inBox(area, w) && !excluded.some((e) => inBox(e, w)))
    .sort((a, b) => cy(a) - cy(b) || a.x0 - b.x0);
  const lines: PLine[] = [];
  for (const w of words) {
    const h = w.y1 - w.y0;
    const line = lines.find((l) => Math.abs(cy(l) - cy(w)) <= 0.6 * Math.max(h, l.y1 - l.y0));
    if (line) {
      line.words.push(w);
      line.x0 = Math.min(line.x0, w.x0);
      line.x1 = Math.max(line.x1, w.x1);
      line.y0 = Math.min(line.y0, w.y0);
      line.y1 = Math.max(line.y1, w.y1);
    } else lines.push({ x0: w.x0, x1: w.x1, y0: w.y0, y1: w.y1, base: w.y1, text: '', words: [w] });
  }
  for (const l of lines) {
    l.words.sort((a, b) => a.x0 - b.x0);
    l.text = l.words.map((w) => w.text).join(' ');
    const ys = l.words.map((w) => w.y1).sort((a, b) => a - b);
    l.base = ys[Math.floor((ys.length - 1) / 2)]!;
  }
  return lines.sort((a, b) => cy(a) - cy(b));
}

/** Řádky, které mají začínat nový odstavec (bez prvního řádku oblasti). */
export function expectedStarts(lines: PLine[], excluded: TopBox[]): PLine[] {
  if (lines.length < 2) return [];
  const right = Math.max(...lines.map((l) => l.x1));
  const centers = lines.map((l) => (l.x0 + l.x1) / 2);
  const centered = Math.max(...centers) - Math.min(...centers) <= 3;
  const widest = Math.max(...lines.map((l) => l.x1 - l.x0));
  const gaps = lines.slice(1).map((l, i) => l.base - lines[i]!.base);
  const sorted = [...gaps].sort((a, b) => a - b);
  const typical = lines.length >= 4 ? sorted[Math.floor((sorted.length - 1) / 2)]! : 0;
  const out: PLine[] = [];
  for (let i = 1; i < lines.length; i++) {
    const prev = lines[i - 1]!;
    const line = lines[i]!;
    // Mezi řádky je výřez (tabulka, vzorec): nejde o souvislý text.
    if (excluded.some((e) => e.y0 < line.y0 && e.y1 > prev.y1 && e.x0 < line.x1 && e.x1 > line.x0))
      continue;
    const marker = MARKER.test(stripWs(line.text));
    const size = (line.y1 - line.y0) / 1.15;
    const first = line.words[0]!;
    const room = centered ? widest - (prev.x1 - prev.x0) : right - prev.x1;
    const short = room >= first.x1 - first.x0 + 0.25 * size + 1.5 && room >= SHORT_FACTOR * size;
    const big =
      typical > 0 && gaps[i - 1]! > typical * GAP_FACTOR && gaps[i - 1]! - typical >= GAP_MIN_EXTRA;
    if (marker || short || big) out.push(line);
  }
  return out;
}

/**
 * Návěští výběru „synonymum“ a „antonymum“: stojí-li v PDF na samostatném řádku, musí být
 * samostatným odstavcem i v obrázku.
 */
export function checkChoiceLabels(lines: PLine[], paragraphs: string[], what: string): Finding[] {
  return ['synonymum', 'antonymum'].flatMap((word): Finding[] => {
    const inPdf = lines.filter((l) => stripWs(l.text) === word).length;
    const shown = paragraphs.filter((p) => p === word).length;
    return inPdf === shown
      ? []
      : [
          {
            check: 'choice-label',
            level: 'FAIL',
            message: `${what}: „${word}“ je v PDF na samostatném řádku ${inPdf}×, v obrázku ${shown}×.`,
          },
        ];
  });
}

/**
 * Pokračovací řádek číslovaného tvrzení („1. Text“, další řádek odsazený pod textem) nesmí
 * v obrázku začínat nový odstavec.
 */
export function checkNumberedItems(lines: PLine[], paragraphs: string[], what: string): Finding[] {
  const starts = paragraphs.map((p) => canon(p));
  const out: Finding[] = [];
  let item: PLine | null = null;
  for (const line of lines) {
    if (/^\d{1,2}\.\s+\p{Lu}/u.test(line.text)) {
      item = line;
      continue;
    }
    const size = (line.y1 - line.y0) / 1.15;
    if (item && !(line.x0 - item.x0 > 4 && line.x0 - item.x0 <= 3 * size)) item = null;
    if (!item) continue;
    const key = keyOf(line.text);
    if (key.length >= 2 && starts.some((p) => p.startsWith(key)))
      out.push({
        check: 'numbered-item',
        level: 'FAIL',
        message: `${what}: řádek „${line.text.slice(0, 24)}“ v PDF pokračuje v číslovaném tvrzení, v obrázku začíná nový odstavec.`,
      });
  }
  return out;
}

/** Klíč začátku odstavce: prvních několik znaků řádku bez mezer. */
const keyOf = (text: string) => [...canon(stripWs(text))].slice(0, 8).join('');

export function checkParagraphStarts(
  lines: PLine[],
  excluded: TopBox[],
  paragraphs: string[],
  what: string,
): Finding[] {
  const starts = paragraphs.map((p) => canon(p));
  const out: Finding[] = [];
  for (const line of expectedStarts(lines, excluded)) {
    const key = keyOf(line.text);
    if (key.length < 2) continue;
    if (!starts.some((p) => p.startsWith(key)))
      out.push({
        check: 'paragraph-start',
        level: 'FAIL',
        message: `${what}: řádek „${line.text.slice(0, 24)}“ začíná v PDF nový odstavec (odrážka, tvrzení nebo zkrácený řádek), v obrázku je slitý s předchozím textem.`,
      });
  }
  return out;
}
