// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildVerifiedKey } from '../../../src/domain/answerKey';
import type { OptionLabel } from '../../../src/domain/testDefinition';
import { makeSyntheticTest } from '../../../src/test/fixtures';
import { sha256 } from '../../content/contentVersion';
import type { CleanDocument } from '../ir';
import type { Fingerprints } from '../keyFingerprints';
import { confirmByFingerprints, toImporterDraft } from './keyDraft';
import type { ScioDraft } from './outputs';

/* SYNTETICKÁ data: q-01 běžná, q-02 se dvěma skupinami. */
const ID = 'synthetic-test';
const ABCD: OptionLabel[] = ['A', 'B', 'C', 'D'];
const EFGH: OptionLabel[] = ['E', 'F', 'G', 'H'];
const doc: CleanDocument = {
  schemaVersion: 1,
  testId: ID,
  sections: [{ id: 's', title: 'Oddíl', order: 1 }],
  questions: [
    { id: 'q-01', options: ABCD },
    {
      id: 'q-02',
      options: [...ABCD, ...EFGH],
      groups: [
        { id: 'g1', options: ABCD },
        { id: 'g2', options: EFGH },
      ],
    },
  ].map((q, i) => ({
    ...q,
    sectionId: 's',
    order: i + 1,
    stem: ['zadání'],
    options: q.options.map((label) => ({ label, text: '' })),
  })),
};
const group = (id: string, labels: string[], candidate: string | null) => ({
  id,
  labels,
  state: candidate ? ('candidate' as const) : ('uncertain' as const),
  candidate,
  marks: candidate ? [{ label: candidate, signals: ['frame' as const] }] : [],
  note: null,
});
const source = (second: string | null = 'F'): ScioDraft => ({
  schemaVersion: 1,
  model: 'proposal-option-groups',
  testId: ID,
  source: { fileName: 'x.pdf', sha256: 'pdf' },
  generatedAt: '2026-01-01T00:00:00.000Z',
  warning: '-',
  questions: [
    { id: 'q-01', number: 1, contentStatus: 'manual', groups: [group('g1', ABCD, 'D')] },
    {
      id: 'q-02',
      number: 2,
      contentStatus: 'manual',
      groups: [group('g1', ABCD, 'A'), group('g2', EFGH, second)],
    },
  ],
});
const fingerprints: Fingerprints = {
  popis: '',
  tests: {
    [ID]: {
      salt: 's',
      groups: 3,
      hashes: {
        '1.1': sha256(`s|${ID}|1|1|D`),
        '2.1': sha256(`s|${ID}|2|1|A`),
        '2.2': sha256(`s|${ID}|2|2|F`),
      },
    },
  },
};

describe('draft SCIO → klíč po skupinách', () => {
  it('úplná shoda s otisky vede až k ověřenému klíči', () => {
    const draft = toImporterDraft(source(), doc, 'pdf');
    expect(draft.candidates.map((c) => [c.questionId, c.groupId])).toEqual([
      ['q-01', undefined],
      ['q-02', 'g1'],
      ['q-02', 'g2'],
    ]);
    const confirmations = confirmByFingerprints(source(), draft, fingerprints);
    const base = makeSyntheticTest();
    const test = makeSyntheticTest({
      sections: [
        {
          ...base.sections[0]!,
          questions: doc.questions.map((q) => ({
            id: q.id,
            order: q.order,
            image: `questions/${q.id}.png`,
            options: q.options.map((o) => o.label),
            ...(q.groups ? { optionGroups: q.groups } : {}),
            topicId: null,
          })),
        },
      ],
    });
    const built = buildVerifiedKey({
      test,
      draft,
      confirmations,
      keyVersion: 'k',
      now: new Date('2026-01-01'),
    });
    expect(built.ok && built.key.answers).toEqual({ 'q-01': 'D', 'q-02': { g1: 'A', g2: 'F' } });
  });

  it('při neshodě nebo nejisté odpovědi nevznikne potvrzení a chyba uvede jen číslo otázky', () => {
    for (const second of ['H', null]) {
      const draft = toImporterDraft(source(second), doc, 'pdf');
      const run = () => confirmByFingerprints(source(second), draft, fingerprints);
      expect(run).toThrow('2 z 3; otázky 2.');
      expect(run).not.toThrow(/\b[A-H]\b/);
    }
  });

  it('draft z jiného PDF nebo s jinými skupinami se nepřevezme', () => {
    expect(() => toImporterDraft(source(), doc, 'jine')).toThrow(/jiného PDF/);
    const other = source();
    other.questions[1]!.groups.pop();
    expect(() => toImporterDraft(other, doc, 'pdf')).toThrow(/q-02/);
  });
});
