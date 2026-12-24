// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { sha256 } from '../content/contentVersion';
import { compareWithFingerprints, fingerprintsSchema, type Fingerprints } from './keyFingerprints';
import type { ScioDraft } from './scio/outputs';

/* SYNTETICKÁ data: smyšlený test se třemi otázkami, č. 2 má dvě skupiny. */
const ID = 'synthetic-otisky';
type Slots = Record<string, string | null>;
const ANSWERS: Slots = { '1.1': 'A', '2.1': 'B', '2.2': 'F', '3.1': 'D' };

const makeDraft = (slots: Slots = ANSWERS): ScioDraft => {
  const numbers = [...new Set(Object.keys(slots).map((s) => Number(s.split('.')[0])))];
  return {
    schemaVersion: 1,
    model: 'proposal-option-groups',
    testId: ID,
    source: { fileName: 'syntetic.pdf', sha256: 'x' },
    generatedAt: '2026-01-01T00:00:00.000Z',
    warning: 'syntetické',
    questions: numbers.map((number) => ({
      id: `q-0${number}`,
      number,
      contentStatus: 'reconstructed',
      groups: Object.entries(slots)
        .filter(([slot]) => slot.startsWith(`${number}.`))
        .map(([slot, candidate]) => ({
          id: `g${slot.split('.')[1]}`,
          labels: slot.endsWith('.2') ? ['E', 'F', 'G', 'H'] : ['A', 'B', 'C', 'D'],
          state: candidate ? 'candidate' : 'uncertain',
          candidate,
          marks: [],
          note: null,
        })),
    })),
  };
};
const makeFingerprints = (slots: Slots = ANSWERS): Fingerprints => ({
  popis: 'syntetické',
  tests: {
    [ID]: {
      salt: 'sul',
      groups: Object.keys(slots).length,
      hashes: Object.fromEntries(
        Object.entries(slots).map(([slot, letter]) => {
          const [number, group] = slot.split('.');
          return [slot, sha256(`sul|${ID}|${number}|${group}|${letter}`)];
        }),
      ),
    },
  },
});

describe('porovnání draftu klíče s otisky', () => {
  it('úplná shoda', () => {
    expect(compareWithFingerprints(makeDraft(), makeFingerprints())).toEqual({
      matched: 4,
      total: 4,
      problems: [],
      ok: true,
    });
  });

  it('neshoda i nejistá odpověď vrátí jen číslo otázky, nikdy písmeno', () => {
    const result = compareWithFingerprints(
      makeDraft({ ...ANSWERS, '2.2': 'G', '3.1': null }),
      makeFingerprints(),
    );
    expect(result).toEqual({ matched: 2, total: 4, problems: [2, 3], ok: false });
    expect(JSON.stringify(result)).not.toMatch(/"[A-H]"/);
  });

  it('nejistá odpověď není shoda, ani kdyby kandidát seděl', () => {
    const draft = makeDraft();
    draft.questions[0]!.groups[0]!.state = 'uncertain';
    expect(compareWithFingerprints(draft, makeFingerprints()).problems).toEqual([1]);
  });

  it('chybějící i přebývající skupina je problém', () => {
    const { '2.2': _g, ...less } = ANSWERS;
    expect(compareWithFingerprints(makeDraft(less), makeFingerprints())).toMatchObject({
      problems: [2],
      ok: false,
    });
    expect(compareWithFingerprints(makeDraft(), makeFingerprints(less))).toMatchObject({
      problems: [2],
      ok: false,
    });
  });

  it('neúplný soubor otisků (méně záznamů, než uvádí) neprojde', () => {
    const fp = makeFingerprints();
    fp.tests[ID]!.groups = 5;
    expect(compareWithFingerprints(makeDraft(), fp).ok).toBe(false);
  });

  it('neznámý test je chyba a schéma odmítne cizí tvar', () => {
    expect(() => compareWithFingerprints(makeDraft(), { popis: '', tests: {} })).toThrow(ID);
    expect(fingerprintsSchema.safeParse(makeFingerprints()).success).toBe(true);
    const bad = makeFingerprints();
    bad.tests[ID]!.hashes['1.1'] = 'A';
    expect(fingerprintsSchema.safeParse(bad).success).toBe(false);
  });
});
