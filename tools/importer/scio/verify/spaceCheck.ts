import type { Finding } from './checks';
import type { PWord } from './poppler';
import type { PLine } from './paragraphCheck';
import { canon } from './source';

/**
 * Mezera uvnitř slova. Zdrojové PDF někdy skládá slovo ze dvou úseků textu, mezi nimiž není znak
 * mezery, jen odstup daný sazbou (např. „Něk“ + „teré“ s odstupem ≈ 0,14 velikosti písma).
 * `pdftotext` takový odstup čte jako konec slova, takže ho porovnání textu bez mezer ani
 * Poppler sám nepozná. Rozhoduje odstup: mezi slovy s odstupem menším než `TIGHT_GAP_EM` nesmí být
 * v obrázku mezera. Poppler znak mezery od odstupu nerozliší, proto práh leží pod nejmenší
 * naměřenou mezerou (v 9 PDF má ze ≈30 000 dvojic slov nejmenší odstup mezera stlačená
 * zarovnáním do bloku ≈0,18 velikosti písma; jediný menší odstup, ≈0,14, je „Něk“ + „teré“).
 * Velikost písma se bere z výšky obou slov (ne celého řádku, který může obsahovat větší písmo).
 * Hodnota je záměrně vlastní (nesdílí se s parserem, `needsSpace` v `structure.ts`).
 */
export const TIGHT_GAP_EM = 0.16;
/** Kolik znaků z okraje slov se porovnává. */
const EDGE = 8;

export interface TightBreak {
  before: string;
  after: string;
  gapEm: number;
}

const lastLetter = /\p{L}$/u;
const firstLetter = /^\p{L}/u;

/** Dvojice sousedních slov na řádku, mezi nimiž je jen odstup menší než mezera, ne mezera. */
export function tightBreaks(lines: PLine[]): TightBreak[] {
  const out: TightBreak[] = [];
  for (const line of lines) {
    const words: PWord[] = line.words;
    for (let i = 0; i + 1 < words.length; i++) {
      const a = words[i]!;
      const b = words[i + 1]!;
      const size = Math.min(a.y1 - a.y0, b.y1 - b.y0) / 1.15;
      if (size <= 0) continue;
      const gapEm = (b.x0 - a.x1) / size;
      if (gapEm < -0.05 || gapEm >= TIGHT_GAP_EM) continue;
      if (!lastLetter.test(a.text) || !firstLetter.test(b.text)) continue;
      // Jednotlivá písmena vedle sebe jsou proměnné ve vzorci, ne slovo.
      if ([...a.text].length < 2 && [...b.text].length < 2) continue;
      out.push({ before: a.text, after: b.text, gapEm });
    }
  }
  return out;
}

const norm = (text: string) => canon(text.replace(/\s+/g, ' '));

/** Každá taková dvojice nesmí být v obrázku oddělena mezerou. */
export function checkSpaceSplits(breaks: TightBreak[], spaced: string[], what: string): Finding[] {
  const texts = spaced.map(norm);
  const out: Finding[] = [];
  const seen = new Set<string>();
  for (const b of breaks) {
    const tail = [...canon(b.before)].slice(-EDGE).join('');
    const head = [...canon(b.after)].slice(0, EDGE).join('');
    const key = `${tail} ${head}`;
    if (seen.has(key) || !texts.some((t) => t.includes(key))) continue;
    seen.add(key);
    out.push({
      check: 'space-split',
      level: 'FAIL',
      message: `${what}: „${b.before}“ a „${b.after}“ jsou v PDF odděleny jen odstupem ${b.gapEm.toFixed(2)} velikosti písma (bez znaku mezery), v obrázku je mezi nimi mezera.`,
    });
  }
  return out;
}
