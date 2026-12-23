/**
 * Poloha jednotlivých znaků v textovém běhu. PDF z Wordu dává celý běh jako jednu položku, ale
 * podtržení je samostatná čára, takže je nutné vědět, kde který znak leží.
 *
 * Šířky znaků jsou šířky písma Times (stejné jako Times New Roman) v tisícinách čtverčíku. Je-li
 * běh širší než součet šířek (zarovnání do bloku), přebytek patří mezerám; bez mezer se šířky
 * škálují poměrně.
 */
const BASE: Record<string, number> = {
  ' ': 250,
  '!': 333,
  '"': 408,
  '#': 500,
  $: 500,
  '%': 833,
  '&': 778,
  "'": 333,
  '(': 333,
  ')': 333,
  '*': 500,
  '+': 564,
  ',': 250,
  '-': 333,
  '.': 250,
  '/': 278,
  ':': 278,
  ';': 278,
  '<': 564,
  '=': 564,
  '>': 564,
  '?': 444,
  '@': 921,
  '[': 333,
  '\\': 278,
  ']': 333,
  '^': 469,
  _: 500,
  '–': 500,
  '—': 1000,
  '−': 564,
  '·': 250,
  '×': 564,
  '„': 444,
  '“': 444,
  '”': 444,
  '‚': 333,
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
};

export function glyphWidth(ch: string): number {
  const direct = BASE[ch];
  if (direct !== undefined) return direct;
  if (/[0-9]/.test(ch)) return 500;
  // znak s diakritikou má šířku základního písmene (č, ř, š, ž, á, é, ě, í, ó, ú, ů, ý, ď, ť, ň)
  const base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (base !== ch && BASE[base] !== undefined) return BASE[base]!;
  return 500;
}

export interface CharSpan {
  ch: string;
  x0: number;
  x1: number;
}

function layoutSpans(
  chars: string[],
  x: number,
  w: number,
  widths: number[],
  spaces: number,
): CharSpan[] {
  const out: CharSpan[] = [];
  const sum = widths.reduce((a, b) => a + b);
  // `widths` je v bodech písma, výpočet vstupu viz `charSpans`/`measuredSpans`
  const extra = w - sum;
  let cursor = x;
  chars.forEach((ch, i) => {
    let width = widths[i]!;
    if (spaces > 0) {
      if (ch === ' ') width += extra / spaces;
    } else width *= w / (sum || 1);
    out.push({ ch, x0: cursor, x1: cursor + width });
    cursor += width;
  });
  return out;
}

/** Znaky běhu podle tabulky šířek písma Times. */
export function charSpans(str: string, x: number, w: number, size: number): CharSpan[] {
  const widths = [...str].map((c) => (glyphWidth(c) / 1000) * size);
  return layoutSpans([...str], x, w, widths, [...str].filter((c) => c === ' ').length);
}

/** Totéž, ale se šířkami změřenými skutečným písmem (kontrola v prohlížeči). */
export function measuredSpans(str: string, x: number, w: number, widths: number[]): CharSpan[] {
  return layoutSpans([...str], x, w, widths, [...str].filter((c) => c === ' ').length);
}
