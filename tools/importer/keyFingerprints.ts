import { z } from 'zod';
import { sha256 } from '../content/contentVersion';
import type { ScioDraft } from './scio/outputs';

/**
 * Porovnání draftu klíče s otisky nezávisle přečteného klíče (`klic-otisky.json`, není v gitu).
 * Otisk: sha256("salt|testId|cisloOtazky|skupina|pismeno"), skupina 1 = A–D, 2 = E–H.
 *
 * Hashuje se VÝHRADNĚ kandidát z draftu. Jiné možnosti se nikdy nezkoušejí (otisk by tím
 * prozradil odpověď) a výsledek obsahuje jen počty a čísla otázek, nikdy písmena.
 */
export const fingerprintsSchema = z.strictObject({
  popis: z.string(),
  tests: z.record(
    z.string(),
    z.strictObject({
      salt: z.string().min(1),
      groups: z.number().int().positive(),
      hashes: z.record(z.string().regex(/^\d+\.[12]$/), z.string().regex(/^[0-9a-f]{64}$/)),
    }),
  ),
});
export type Fingerprints = z.output<typeof fingerprintsSchema>;

export interface FingerprintResult {
  matched: number;
  total: number;
  /** Čísla otázek, kde se kandidát neshoduje, je nejistý nebo na jedné straně chybí. */
  problems: number[];
  ok: boolean;
}

export function compareWithFingerprints(
  draft: ScioDraft,
  fingerprints: Fingerprints,
): FingerprintResult {
  const expected = fingerprints.tests[draft.testId];
  if (!expected) throw new Error(`Soubor otisků neobsahuje test ${draft.testId}.`);
  const problems = new Set<number>();
  const seen = new Set<string>();
  let matched = 0;
  for (const question of draft.questions)
    question.groups.forEach((group, index) => {
      const slot = `${question.number}.${index + 1}`;
      const known = seen.has(slot);
      seen.add(slot);
      const input = [expected.salt, draft.testId, question.number, index + 1, group.candidate];
      if (
        !known &&
        group.state === 'candidate' &&
        group.candidate !== null &&
        sha256(input.join('|')) === expected.hashes[slot]
      )
        matched++;
      else problems.add(question.number);
    });
  for (const slot of Object.keys(expected.hashes))
    if (!seen.has(slot)) problems.add(Number(slot.split('.')[0]));
  return {
    matched,
    total: expected.groups,
    problems: [...problems].sort((a, b) => a - b),
    ok:
      problems.size === 0 &&
      matched === expected.groups &&
      Object.keys(expected.hashes).length === expected.groups,
  };
}
