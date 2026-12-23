import type { AnswerKey } from '../domain/answerKey';
import type { TestDefinition } from '../domain/testDefinition';

/**
 * SYNTETICKÁ TESTOVACÍ DATA. Nejde o oficiální obsah SCIO; slouží výhradně
 * k ověření logiky. Nikdy se nesmí dostat do `public/`.
 */
export function makeSyntheticTest(overrides: Partial<TestDefinition> = {}): TestDefinition {
  return {
    schemaVersion: 1,
    id: 'synthetic-test',
    contentVersion: 'v1',
    title: 'SYNTETICKÝ TEST (není oficiální)',
    metadata: {
      source: 'syntetická vývojová data',
      verified: false,
      date: null,
      dateLabel: null,
      variant: null,
    },
    sections: [
      {
        id: 'synthetic-section-a',
        title: 'Syntetický oddíl A',
        order: 1,
        timeLimitSeconds: null,
        questions: [
          {
            id: 'sq-1',
            order: 1,
            image: 'questions/sq-1.png',
            options: ['A', 'B', 'C'],
            topicId: null,
          },
          {
            id: 'sq-2',
            order: 2,
            image: 'questions/sq-2.png',
            options: ['A', 'B', 'C'],
            topicId: null,
          },
        ],
      },
      {
        id: 'synthetic-section-b',
        title: 'Syntetický oddíl B',
        order: 2,
        timeLimitSeconds: null,
        questions: [
          {
            id: 'sq-3',
            order: 1,
            image: 'questions/sq-3.png',
            options: ['A', 'B', 'C', 'D'],
            topicId: null,
          },
        ],
      },
    ],
    answerKey: null,
    explanations: null,
    scoring: null,
    ...overrides,
  };
}

export function makeSyntheticKey(overrides: Partial<AnswerKey> = {}): AnswerKey {
  return {
    schemaVersion: 1,
    testId: 'synthetic-test',
    testContentVersion: 'v1',
    keyVersion: 'k1',
    status: 'verified',
    verifiedAt: '2026-01-01T00:00:00.000Z',
    answers: { 'sq-1': 'A', 'sq-2': 'B', 'sq-3': 'C' },
    ...overrides,
  };
}

/** Surová (nevalidovaná) podoba `test.json` pro testy parserů. */
/** Surový `test.json` syntetického testu s OVĚŘENÝMI metadaty (jen takový je „ready“). */
export function rawTestJson(): Record<string, unknown> {
  const t = makeSyntheticTest();
  t.metadata.verified = true;
  return JSON.parse(
    JSON.stringify({ ...t, answerKey: undefined, explanations: undefined, scoring: undefined }),
  );
}
