import { charSpans } from '../charSpans';
import type { Finding } from './checks';
import type { Img } from './pixels';

/**
 * Síla tahů stejných znaků v možnostech jedné otázky. Měří se inkoust v políčku znaku v hotovém
 * obrázku, ne název písma: tentýž znak může být tučný ve zdroji, nebo ho zesílí až vykreslení
 * (hinting zaokrouhlí čáru na 2 px místo 1 px, když má znak v jedné možnosti o něco větší písmo).
 * Obojí by jednu možnost opticky odlišilo.
 */

/** Úsek textu v bodech PDF (y nahoru). */
export interface GlyphRun {
  str: string;
  x: number;
  w: number;
  y0: number;
  y1: number;
}
export interface GlyphImage {
  img: Img;
  /** Oblast, kterou obrázek zobrazuje (body PDF, y nahoru). */
  region: { x0: number; x1: number; y0: number; y1: number };
  runs: GlyphRun[];
}

/** Nejvyšší přípustný poměr nejsilnějšího výskytu znaku v jedné a v jiné možnosti. */
export const MAX_WEIGHT_RATIO = 1.3;
const MEASURED = /[\p{L}\d=+−–<>≤≥≠×·]/u;

/**
 * Nejsilnější výskyt každého znaku: inkoust vztažený ke čtverci výšky písma. Poloha písmen uvnitř
 * víceznakového slova se jen odhaduje, proto se měří číslice, znaménka a samostatná písmena.
 */
export function glyphWeights({ img, region, runs }: GlyphImage): Map<string, number> {
  const scale = img.width / (region.x1 - region.x0);
  const out = new Map<string, number>();
  for (const r of runs) {
    const h = r.y1 - r.y0;
    if (h <= 0 || r.str.length === 0) continue;
    const top = Math.max(0, Math.round((region.y1 - r.y1) * scale));
    const bottom = Math.min(img.height, Math.round((region.y1 - r.y0) * scale));
    const letters = r.str.match(/\p{L}/gu)?.length ?? 0;
    for (const s of charSpans(r.str, r.x, r.w, h)) {
      if (!MEASURED.test(s.ch) || (letters > 1 && /\p{L}/u.test(s.ch))) continue;
      const left = Math.max(0, Math.round((s.x0 - region.x0) * scale));
      const right = Math.min(img.width, Math.round((s.x1 - region.x0) * scale));
      let ink = 0;
      for (let y = top; y < bottom; y++)
        for (let x = left; x < right; x++) ink += 255 - img.data[y * img.width + x]!;
      const weight = ink / 255 / (h * scale) ** 2;
      out.set(s.ch, Math.max(out.get(s.ch) ?? 0, weight));
    }
  }
  return out;
}

/**
 * Znaky, které jsou v některé možnosti výrazně silnější než v jiné. Porovnává se nejsilnější výskyt
 * v každé možnosti: rozdíl uvnitř výrazu, který mají všechny možnosti stejně, žádnou neodlišuje.
 */
export function unevenGlyphs(options: GlyphImage[]): string[] {
  const all = options.map(glyphWeights);
  const chars = new Set(all.flatMap((m) => [...m.keys()]));
  return [...chars].filter((ch) => {
    const w = all.flatMap((m) => (m.has(ch) ? [m.get(ch)!] : []));
    return w.length > 1 && Math.max(...w) > MAX_WEIGHT_RATIO * Math.min(...w);
  });
}

/** Nález nejmenuje možnost, jen znak. */
export function checkGlyphWeights(options: GlyphImage[]): Finding[] {
  const chars = unevenGlyphs(options);
  if (chars.length === 0) return [];
  return [
    {
      check: 'glyph-weight',
      level: 'FAIL',
      message: `Stejný znak má v jedné možnosti výrazně silnější tahy než v jiné (${chars.map((c) => `„${c}“`).join(', ')}).`,
    },
  ];
}
