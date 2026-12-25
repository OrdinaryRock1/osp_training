import { LABEL_WORD, toTop } from './cropCheck';
import type { Finding } from './checks';
import type { Manifest } from './manifest';
import {
  checkChoiceLabels,
  checkNumberedItems,
  checkParagraphStarts,
  linesIn,
} from './paragraphCheck';
import type { PopplerDoc } from './poppler';

type ManifestQuestion = Manifest['questions'][number];

/**
 * Začátky odstavců zadání a textových kontextů otázky proti PDF (viz `paragraphCheck.ts`).
 * Řádky možností, čísla otázky a výřezů se nekontrolují.
 */
export function paragraphStartFindings(
  manifest: Manifest,
  doc: PopplerDoc,
  q: ManifestQuestion,
  paragraphs: string[],
): Finding[] {
  const out: Finding[] = [];
  const areas: Array<{ page: number; area: ManifestQuestion['area']; what: string; own: boolean }> =
    [{ page: q.page, area: q.area, what: 'Zadání', own: true }];
  for (const id of q.contextIds) {
    const c = manifest.contexts.find((x) => x.id === id);
    if (c && c.crop === null && !c.mergedInto)
      areas.push({ page: c.page, area: c.area, what: `Kontext ${c.id}`, own: false });
  }
  for (const a of areas) {
    const page = doc.pages[a.page - 1];
    if (!page) continue;
    const box = toTop(page, a.area);
    const excluded = [
      ...q.crops.filter((c) => c.page === a.page).map((c) => toTop(page, c.region)),
      ...manifest.contexts
        .filter((c) => c.crop && c.crop.page === a.page)
        .map((c) => toTop(page, c.crop!.region)),
    ];
    let lines = linesIn(page, box, excluded);
    if (a.own) {
      out.push(...checkChoiceLabels(lines, paragraphs, a.what));
      // Jen zadání: nad prvním návěštím možnosti, bez řádku s číslem otázky.
      const label = lines.find((l) => LABEL_WORD.test(l.words[0]!.text));
      if (label) lines = lines.filter((l) => l.y1 <= label.y0 + 0.5);
      lines = lines.filter((l) => l.text.trim() !== `${q.number}.`);
    }
    out.push(...checkParagraphStarts(lines, excluded, paragraphs, a.what));
    out.push(...checkNumberedItems(lines, paragraphs, a.what));
  }
  return out;
}
