import { OPTION_WIDTH_PX } from '../cropSize';
import type { Finding } from './checks';

/**
 * Meze px/pt pro zdrojové písmo 9–10,75 b: menší poměr znamená text ve výřezu zjevně menší než
 * okolní text, větší zjevně větší.
 */
export const CROP_PX_PER_PT = { min: 1.75, max: 2.2 };

export function checkCropSize(id: string, shownPx: number, widthPt: number): Finding[] {
  const k = shownPx / widthPt;
  const limitedByWidth = k < CROP_PX_PER_PT.min && shownPx >= OPTION_WIDTH_PX - 2;
  if (limitedByWidth || (k >= CROP_PX_PER_PT.min && k <= CROP_PX_PER_PT.max)) return [];
  return [
    {
      check: 'crop-size',
      level: 'FAIL',
      message: `Výřez ${id} je zobrazen v poměru ${k.toFixed(2)} px/pt; text ve výřezu by neměl stejnou velikost jako okolní text.`,
    },
  ];
}
