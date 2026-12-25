import type { Repository } from '../data/db/repository';
import type { AnswerKey } from '../domain/answerKey';
import { lockedTests, testIdsOf, type Attempt, type QuestionResponse } from '../domain/attempt';
import type { ValidCatalogItem } from '../domain/catalogItem';
import {
  evaluateAttempt,
  evaluationBlockers,
  toResult,
  type AttemptResult,
  type Evaluation,
} from '../domain/evaluation';

export interface EvaluationServices {
  repository: Repository;
  loadKey: (item: ValidCatalogItem) => Promise<AnswerKey>;
  now: () => number;
}

export type FinishedEvaluation =
  | { status: 'not_available'; reasons: string[] }
  /** Běží jiný pokus téhož testu; klíč se kvůli němu nenačetl. */
  | { status: 'waiting'; runningId: string }
  | { status: 'failed'; message: string }
  | {
      status: 'ready';
      evaluation: Evaluation;
      /** `null` = výsledek se nepodařilo uložit (`saveError`). */
      result: AttemptResult | null;
      saveError: string | null;
    };

const text = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Vyhodnotí odevzdaný pokus, i dodatečně. Klíč se stáhne, až když je pokus odevzdaný, všechno
 * ostatní sedí a neběží (ani není v pauze) jiný pokus téhož testu.
 */
export async function evaluateFinished(
  { repository, loadKey, now }: EvaluationServices,
  attempt: Attempt,
  responses: ReadonlyMap<string, QuestionResponse>,
  item: ValidCatalogItem | null,
): Promise<FinishedEvaluation> {
  const test = item?.test ?? null;
  const reasons = evaluationBlockers(attempt, test);
  if (reasons.length || !item) return { status: 'not_available', reasons };

  let key: AnswerKey;
  try {
    const { attempts } = await repository.listAttempts();
    const locked = lockedTests(attempts, now());
    const running = testIdsOf(attempt)
      .map((id) => locked.get(id))
      .find((id) => id !== undefined);
    if (running) return { status: 'waiting', runningId: running };
    key = await loadKey(item);
  } catch (error) {
    return { status: 'failed', message: text(error) };
  }
  const evaluated = evaluateAttempt({ attempt, responses, test, key });
  if (evaluated.status === 'not_available') return evaluated;
  const { evaluation } = evaluated;
  try {
    const result = await repository.saveResult(toResult(attempt, evaluation, now()));
    return { status: 'ready', evaluation, result, saveError: null };
  } catch (error) {
    return { status: 'ready', evaluation, result: null, saveError: text(error) };
  }
}
