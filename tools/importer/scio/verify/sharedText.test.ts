import { rangeNumber, SOURCE_CORRECTIONS } from '../sourceCorrections';
import type { Manifest } from './manifest';
import { hasSharedText, needsSharedText } from './sharedText';

it('společný text potřebují úlohy 24–39 a 60–66', () => {
  const all = Array.from({ length: 66 }, (_, i) => i + 1).filter(needsSharedText);
  expect(all).toEqual([
    ...Array.from({ length: 16 }, (_, i) => 24 + i),
    ...Array.from({ length: 7 }, (_, i) => 60 + i),
  ]);
});

it('instrukce, nadpisy sloupců ani nevykreslený kontext společným textem nejsou', () => {
  const contexts = new Map(
    [
      { id: 'pokyn', kind: 'instruction' },
      { id: 'sloupce', kind: 'text', role: 'column-headings' },
      { id: 'text', kind: 'stimulus' },
      { id: 'cast', kind: 'text', mergedInto: 'text' },
    ].map((c) => [c.id, c as unknown as Manifest['contexts'][number]]),
  );
  const shown = (id: string) => id === 'text';
  expect(hasSharedText(['pokyn', 'sloupce'], contexts, () => true)).toBe(false);
  expect(hasSharedText(['pokyn'], contexts, shown)).toBe(false);
  expect(hasSharedText(['pokyn', 'text'], contexts, shown)).toBe(true);
  expect(hasSharedText(['cast'], contexts, shown)).toBe(true);
  expect(hasSharedText(['text'], contexts, () => false)).toBe(false);
});

it('oprava zdroje platí jen pro svůj soubor a otázku', () => {
  const [fix] = SOURCE_CORRECTIONS;
  expect(fix).toMatchObject({ testId: 'osp-2025-01-leden', question: 39, sharedTextAs: 38 });
  expect(rangeNumber(fix!.pdfSha256, 39)).toBe(38);
  expect(rangeNumber(fix!.pdfSha256, 40)).toBe(40);
  expect(rangeNumber('jiny', 39)).toBe(39);
});
