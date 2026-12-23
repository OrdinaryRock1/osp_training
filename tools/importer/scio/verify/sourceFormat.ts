import { INK } from './pixels';
import type { Gray, PPage, PSegment, PWord } from './poppler';
import { stripWs } from './source';

/**
 * Formátování zdroje čtené Popplerem: kurzíva a tučné písmo z písem (`pdftohtml -xml`), podtržení
 * z vykreslené stránky (`pdftoppm`): souvislá tenká vodorovná čára těsně pod účařím slova.
 * Pozice znaků uvnitř slova se odhadují z šířek písmen Times New Roman přepočtených na šířku
 * slova (rozhodují se jen znaky na kraji podtržení, např. tečka za podtrženým slovem).
 */
export interface Fmt {
  italic: string;
  bold: string;
  underline: string;
}

/** Hodnoty ve tisícinách em (Times New Roman); přesnost stačí k určení, kde končí podtržení. */
const W: Record<string, number> = {
  a: 444,
  b: 500,
  c: 444,
  d: 500,
  e: 444,
  f: 333,
  g: 500,
  h: 500,
  i: 278,
  j: 278,
  k: 500,
  l: 278,
  m: 778,
  n: 500,
  o: 500,
  p: 500,
  q: 500,
  r: 333,
  s: 389,
  t: 278,
  u: 500,
  v: 500,
  w: 722,
  x: 500,
  y: 500,
  z: 444,
  A: 722,
  B: 667,
  C: 667,
  D: 722,
  E: 611,
  F: 556,
  G: 722,
  H: 722,
  I: 333,
  J: 389,
  K: 722,
  L: 611,
  M: 889,
  N: 722,
  O: 722,
  P: 556,
  Q: 722,
  R: 667,
  S: 556,
  T: 611,
  U: 722,
  V: 722,
  W: 944,
  X: 722,
  Y: 722,
  Z: 611,
  ' ': 250,
  '.': 250,
  ',': 250,
  ':': 278,
  ';': 278,
  '!': 333,
  '?': 444,
  '-': 333,
  '(': 333,
  ')': 333,
  '/': 278,
  "'": 180,
  '"': 408,
  '%': 833,
  '+': 564,
  '=': 564,
  '„': 444,
  '“': 444,
  '”': 444,
  '–': 500,
  '—': 1000,
  '…': 1000,
};
const widthOf = (ch: string) => W[ch.normalize('NFD')[0]!] ?? 500;

const center = (b: { x0: number; x1: number; y0: number; y1: number }) => ({
  x: (b.x0 + b.x1) / 2,
  y: (b.y0 + b.y1) / 2,
});
export type TopBox = { x0: number; y0: number; x1: number; y1: number };
const inBox = (b: TopBox, box: TopBox, pad = 0) => {
  const c = center(b);
  return c.x >= box.x0 - pad && c.x <= box.x1 + pad && c.y >= box.y0 - pad && c.y <= box.y1 + pad;
};

/** Vodorovné úseky podtržení pod slovem v pixelech stránky (viz výše), v bodech. */
export function underlineSpans(word: PWord, gray: Gray): Array<[number, number]> {
  const s = gray.scale;
  const h = word.y1 - word.y0;
  // účaří ≈ dolní okraj písma bez dolních dříků (u Times 0,216 em při výšce rámečku ≈ 1,107 em)
  const baseline = word.y1 - 0.195 * h;
  const rowFrom = Math.round((baseline + 0.45) * s);
  const rowTo = Math.round((baseline + 2.0) * s);
  const px0 = Math.max(0, Math.floor((word.x0 - 0.5) * s));
  const px1 = Math.min(gray.width, Math.ceil((word.x1 + 0.5) * s));
  const spans: Array<[number, number]> = [];
  for (let y = rowFrom; y <= rowTo && y < gray.height; y++) {
    let start = -1;
    for (let x = px0; x <= px1; x++) {
      const ink = x < px1 && gray.data[y * gray.width + x]! < INK;
      if (ink && start < 0) start = x;
      if (!ink && start >= 0) {
        // úsek musí být nejméně 2,2 b dlouhý a nad ním (o ≥ 1,5 px výš) nesmí být plný inkoust
        // (písmo), jinak jde o spodek písmen
        if ((x - start) / s >= 2.2) spans.push([start / s, x / s]);
        start = -1;
      }
    }
  }
  // sloučení úseků z více řádků
  spans.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const sp of spans) {
    const last = merged[merged.length - 1];
    if (last && sp[0] <= last[1] + 0.3) last[1] = Math.max(last[1], sp[1]);
    else merged.push([sp[0], sp[1]]);
  }
  return merged;
}

function meanGray(word: PWord, gray: Gray): number {
  const s = gray.scale;
  const x0 = Math.max(0, Math.floor(word.x0 * s));
  const x1 = Math.min(gray.width, Math.ceil(word.x1 * s));
  const y0 = Math.max(0, Math.floor(word.y0 * s));
  const y1 = Math.min(gray.height, Math.ceil(word.y1 * s));
  let sum = 0;
  let n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      sum += gray.data[y * gray.width + x]!;
      n++;
    }
  return n ? sum / n : 255;
}

/**
 * Podtržené znaky slova (bez mezer). Úsek čáry se bere jen tehdy, když leží pod středy aspoň dvou
 * znaků: patky dolních dříků (p, g, j, y) jsou krátké, leží jen pod jedním znakem, a podtržením
 * nejsou. Podtržení jediného písmene se tak nepozná a vyjde jako rozdíl proti vykreslenému textu.
 */
export function underlinedChars(word: PWord, gray: Gray): string {
  // Bílé písmo na tmavém podkladu (černé pruhy „Text 1“): okraj plochy není podtržení.
  if (meanGray(word, gray) < 140) return '';
  const spans = underlineSpans(word, gray);
  if (spans.length === 0) return '';
  const chars = [...word.text];
  const total = chars.reduce((n, c) => n + widthOf(c), 0);
  const width = word.x1 - word.x0;
  let acc = 0;
  const mids = chars.map((ch) => {
    const mid = word.x0 + ((acc + widthOf(ch) / 2) / total) * width;
    acc += widthOf(ch);
    return mid;
  });
  const under = new Set<number>();
  for (const [a, b] of spans) {
    const covered = mids.flatMap((m, i) => (m >= a - 0.3 && m <= b + 0.3 ? [i] : []));
    if (covered.length >= 2) for (const i of covered) under.add(i);
  }
  // Řady podtržítek (vynechaná místa) vypadají jako čára pod účařím, ale jsou to znaky.
  return stripWs(chars.filter((ch, i) => under.has(i) && ch !== '_').join(''));
}

/**
 * Formátování textu mimo výřezy: `inRegion` vybírá oblast (střed slova/úseku), `excluded` jsou
 * oblasti výřezů (text v nich je v obrázku, ne v textu).
 */
export function sourceFormat(
  page: PPage,
  gray: Gray,
  inRegion: (b: TopBox) => boolean,
  excluded: TopBox[],
  options: { ignoreBold?: boolean; ignoreUnderline?: boolean } = {},
): Fmt {
  const out: Fmt = { italic: '', bold: '', underline: '' };
  const skip = (b: TopBox) => excluded.some((e) => inBox(b, e, 0.5));
  const segs: PSegment[] = page.segments.filter((s) => inRegion(s) && !skip(s));
  for (const s of segs) {
    const visible = stripWs(s.text);
    if (!visible) continue;
    if (s.italic && !/symbol/i.test(s.family)) out.italic += visible;
    if (s.bold && !options.ignoreBold) out.bold += visible;
  }
  if (!options.ignoreUnderline)
    for (const w of page.words.filter((x) => inRegion(x) && !skip(x)))
      out.underline += underlinedChars(w, gray);
  return out;
}

export { inBox };
