import type { Manifest } from './manifest';

/** Úlohy, které ve SCIO OSP vždy stojí na společném textu, tabulce nebo grafu. */
export const needsSharedText = (question: number): boolean =>
  (question >= 24 && question <= 39) || (question >= 60 && question <= 66);

/**
 * Má obrázek otázky aspoň jeden společný text? Instrukce ani nadpisy sloupců se nepočítají a
 * `isShown` říká, jestli se z kontextu (nebo z výřezu, do kterého je sloučený) opravdu něco vykreslilo.
 */
export function hasSharedText(
  contextIds: readonly string[],
  contexts: ReadonlyMap<string, Manifest['contexts'][number]>,
  isShown: (id: string) => boolean,
): boolean {
  return contextIds.some((id) => {
    const c = contexts.get(id);
    if (!c || (c.kind !== 'stimulus' && c.kind !== 'text') || c.role === 'column-headings')
      return false;
    return isShown(c.mergedInto ?? c.id);
  });
}
