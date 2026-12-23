import { toTop } from './cropCheck';
import type { Finding } from './checks';
import type { Manifest } from './manifest';
import { linesIn } from './paragraphCheck';
import type { PopplerDoc } from './poppler';
import { checkSpaceSplits, tightBreaks } from './spaceCheck';

type ManifestQuestion = Manifest['questions'][number];

/**
 * Mezery uvnitř slov v zadání, kontextech i možnostech otázky proti PDF (viz `spaceCheck.ts`).
 * Slova ve výřezech se nekontrolují (jsou to obrázky).
 */
export function spaceSplitFindings(
  manifest: Manifest,
  doc: PopplerDoc,
  q: ManifestQuestion,
  spaced: string[],
): Finding[] {
  const out: Finding[] = [];
  const areas: Array<{ page: number; area: ManifestQuestion['area']; what: string }> = [
    { page: q.page, area: q.area, what: 'Zadání a možnosti' },
  ];
  for (const id of q.contextIds) {
    const c = manifest.contexts.find((x) => x.id === id);
    if (c && c.crop === null && !c.mergedInto)
      areas.push({ page: c.page, area: c.area, what: `Kontext ${c.id}` });
  }
  for (const a of areas) {
    const page = doc.pages[a.page - 1];
    if (!page) continue;
    const excluded = [
      ...q.crops.filter((c) => c.page === a.page).map((c) => toTop(page, c.region)),
      ...manifest.contexts
        .filter((c) => c.crop && c.crop.page === a.page)
        .map((c) => toTop(page, c.crop!.region)),
    ];
    const lines = linesIn(page, toTop(page, a.area), excluded);
    out.push(...checkSpaceSplits(tightBreaks(lines), spaced, a.what));
  }
  return out;
}
