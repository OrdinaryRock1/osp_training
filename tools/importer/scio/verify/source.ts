export { ToolMissingError } from './poppler';

/**
 * Sjednocení kódování stejného znaku: symbolové písmo Wordu používá oblast soukromého použití
 * (U+F0xx = kód znaku ve fontu Symbol, viz tabulka Adobe Symbol), vykreslený text používá běžné
 * znaky Unicode. Nic dalšího se nenormalizuje (písmena, číslice ani znaménka se nesmí měnit).
 * Tabulka je záměrně vlastní (nesdílí se s parserem), aby kontrola neopakovala jeho chybu.
 */
const SYMBOL: Record<string, string> = {
  '\uf0b7': '•',
  '\uf02d': '−',
  '\uf0d7': '·',
  '\uf0b4': '×',
  '\uf0b1': '±',
  '\uf0a3': '≤',
  '\uf0b3': '≥',
  '\uf0b9': '≠',
  '\uf0ae': '→',
  '\uf02b': '+',
  '\uf03c': '<',
  '\uf03d': '=',
  '\uf03e': '>',
  '\uf070': 'π',
  '\uf028': '(',
  '\uf029': ')',
  '\uf02c': ',',
  '\uf02e': '.',
  '\uf02f': '/',
  '\uf0e6': '(', // horní dílec velké levé závorky
  '\uf0f6': ')', // horní dílec velké pravé závorky
  '\uf0e7': '', // prodloužení a spodní dílce velkých závorek
  '\uf0e8': '',
  '\uf0f7': '',
  '\uf0f8': '',
  ...Object.fromEntries(
    Array.from({ length: 10 }, (_, i) => [String.fromCharCode(0xf030 + i), String(i)]),
  ),
};
/** Různé zápisy téhož znaku v běžném Unicode. */
const SAME: Record<string, string> = {
  '\u2022': '•',
  '\u22c5': '·',
  '\u00b7': '·',
  '\u2212': '−',
  '\u00d7': '×',
  '\u00b1': '±',
};
export const canon = (text: string) =>
  [...text.normalize('NFC')]
    .map((ch) => {
      const base = SYMBOL[ch] ?? ch;
      return SAME[base] ?? base;
    })
    .join('');

/** Normalizace pro porovnání: jen mezery a zalomení řádků (včetně nezlomitelné mezery) a kódování. */
export const stripWs = (text: string) =>
  canon(text.replace(/[\s\u200b-\u200d\u2060-\u2064\ufeff]+/g, ''));
