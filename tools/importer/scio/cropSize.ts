/**
 * Velikost výřezů zadání a možností v obrázku otázky: text ve výřezu má být stejně velký jako
 * okolní text. Poměr px/pt se proto odvozuje z velikosti písma zdroje, ne z pevné konstanty.
 */

/** Velikost písma zadání a možností v obrázku otázky (CSS px). */
export const TEXT_PX = 18;
/**
 * Patkové písmo zdroje (Times) má při stejné velikosti nižší verzálky než bezpatkové písmo
 * obrázku; stejný poměr se používá i pro kurzívu v textu.
 */
export const TIMES_FACTOR = 1.08;

/** Šířka obsahu obrázku otázky (`#question` 760 px bez vnitřních okrajů 2 × 32 px). */
export const STEM_WIDTH_PX = 696;
/** Šířka sloupce s textem možnosti: bez návěští (1.6em) a mezery 14 px. */
export const OPTION_WIDTH_PX = STEM_WIDTH_PX - 1.6 * TEXT_PX - 14;

/** Nejčastější velikost písma podle počtu znaků (indexy a popisky grafů ji neurčí). */
export function bodyFontSize(runs: Array<{ size: number; str: string }>): number {
  const count = new Map<number, number>();
  for (const r of runs) {
    const size = Math.round(r.size * 10) / 10;
    count.set(size, (count.get(size) ?? 0) + r.str.trim().length);
  }
  let best = 0;
  let max = 0;
  for (const [size, n] of count)
    if (n > max) {
      best = size;
      max = n;
    }
  if (!best) throw new Error('V oblasti otázky není žádný text, nelze určit velikost písma.');
  return best;
}

/**
 * Společný poměr px/pt pro sadu výřezů: text jako okolní, ale nejširší výřez se musí vejít.
 * `capped` říká, že kvůli šířce je text menší než okolní.
 */
export function cropScale(
  fontPt: number,
  widthsPt: number[],
  availablePx: number,
): { pxPerPt: number; capped: boolean } {
  const wanted = (TEXT_PX * TIMES_FACTOR) / fontPt;
  const widest = Math.max(0, ...widthsPt);
  const fit = widest > 0 ? availablePx / widest : wanted;
  return fit < wanted ? { pxPerPt: fit, capped: true } : { pxPerPt: wanted, capped: false };
}
