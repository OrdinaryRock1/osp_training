/**
 * Testy, které potřebují soubory mimo git (zdrojová PDF v `docs/`) nebo nástroje (Poppler,
 * Edge), se bez nich přeskočí. Tato zpráva v sestavě testů říká proč, aby přeskočení nebylo
 * záhadné a aby nešlo omylem považovat za úspěch.
 */
export function noteSkip(skipped: boolean, reason: string): void {
  if (skipped) console.warn(`[přeskočeno] ${reason}`);
}
