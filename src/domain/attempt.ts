import { z } from 'zod';
import { deriveStatus } from './catalogItem';
import { idSchema, nonEmptyString, positiveInt } from './ids';
import { parseVersioned, type ParseResult } from './parse';
import {
  groupsOf,
  optionGroupSchema,
  optionLabelSchema,
  type OptionLabel,
  type TestDefinition,
  type TestSection,
} from './testDefinition';

/**
 * Pokus a jeho přechody. Čisté funkce bez hodin, Reactu a databáze: čas se vždy předává.
 * Zdrojem pravdy o čase je absolutní `deadlineAt` každého oddílu, ne běžící odpočet.
 */
export const ATTEMPT_SCHEMA_VERSION = 1;

const epochMs = z.number().int().nonnegative();
const attemptIdSchema = z.string().min(1).max(100);

export const attemptQuestionSchema = z.strictObject({
  questionId: idSchema,
  /** Číslo úlohy podle testu (`order`), např. 1–33 a 34–66. */
  number: positiveInt,
  /** Samostatně vybírané skupiny možností; běžná otázka má právě jednu. */
  groups: z.array(optionGroupSchema).min(1),
});
export type AttemptQuestion = z.output<typeof attemptQuestionSchema>;

export const attemptSectionSchema = z
  .strictObject({
    sectionId: idSchema,
    title: nonEmptyString,
    /** `null` jen u procvičování bez limitu. */
    timeLimitSeconds: positiveInt.nullable(),
    status: z.enum(['pending', 'active', 'closed']),
    startedAt: epochMs.nullable(),
    deadlineAt: epochMs.nullable(),
    closedAt: epochMs.nullable(),
    closedBy: z.enum(['user', 'timeout']).nullable(),
    questions: z.array(attemptQuestionSchema).min(1),
  })
  .superRefine((s, ctx) => {
    const bad = (message: string) => ctx.addIssue({ code: 'custom', message });
    if ((s.status === 'pending') !== (s.startedAt === null))
      bad('Začátek oddílu neodpovídá stavu.');
    if ((s.status === 'closed') !== (s.closedAt !== null)) bad('Konec oddílu neodpovídá stavu.');
    if ((s.closedAt === null) !== (s.closedBy === null)) bad('Důvod ukončení neodpovídá stavu.');
    const expected =
      s.startedAt === null || s.timeLimitSeconds === null
        ? null
        : s.startedAt + s.timeLimitSeconds * 1000;
    if (s.deadlineAt !== expected) bad('Termín oddílu neodpovídá začátku a limitu.');
  });
export type AttemptSection = z.output<typeof attemptSectionSchema>;

export const attemptModeSchema = z.enum(['full_test', 'section', 'untimed_practice']);
export type AttemptMode = z.output<typeof attemptModeSchema>;

export const attemptSchema = z
  .strictObject({
    schemaVersion: z.literal(ATTEMPT_SCHEMA_VERSION),
    id: attemptIdSchema,
    testId: idSchema,
    /** `contentVersion` testu při zahájení. */
    testContentVersion: nonEmptyString,
    testTitle: nonEmptyString,
    mode: attemptModeSchema,
    status: z.enum(['in_progress', 'submitted', 'auto_submitted', 'abandoned']),
    startedAt: epochMs,
    finishedAt: epochMs.nullable(),
    sections: z.array(attemptSectionSchema).min(1),
  })
  .superRefine((a, ctx) => {
    const bad = (message: string) => ctx.addIssue({ code: 'custom', message });
    const running = a.status === 'in_progress';
    if (running !== (a.finishedAt === null)) bad('Čas dokončení neodpovídá stavu pokusu.');
    if (a.sections.filter((s) => s.status === 'active').length > 1)
      bad('Aktivní smí být jen jeden oddíl.');
    const done = a.sections.every((s) => s.status === 'closed');
    if (running && done) bad('Pokus se všemi ukončenými oddíly musí být odevzdaný.');
    if ((a.status === 'submitted' || a.status === 'auto_submitted') && !done)
      bad('Odevzdaný pokus má neukončený oddíl.');
    const rank = { closed: 0, active: 1, pending: 2 };
    if (a.sections.some((s, i) => i > 0 && rank[a.sections[i - 1]!.status] > rank[s.status]))
      bad('Oddíly nejsou v pevném pořadí.');
    if (a.mode !== 'full_test' && a.sections.length !== 1)
      bad('Režim jednoho oddílu má mít právě jeden oddíl.');
    if (a.sections.some((s) => (s.timeLimitSeconds === null) !== (a.mode === 'untimed_practice')))
      bad('Limit oddílu neodpovídá režimu.');
    const ids = a.sections.flatMap((s) => s.questions.map((q) => q.questionId));
    if (new Set(ids).size !== ids.length) bad('Otázky se v pokusu opakují.');
  });
export type Attempt = z.output<typeof attemptSchema>;

export const responseSchema = z.strictObject({
  attemptId: attemptIdSchema,
  questionId: idSchema,
  sectionId: idSchema,
  /** Odpověď za každou skupinu možností; chybějící klíč = skupina bez odpovědi. */
  answers: z.record(idSchema, optionLabelSchema),
  markedForReview: z.boolean(),
  updatedAt: epochMs,
});
/** Odpověď na otázku (`Response` je v prohlížeči obsazené jméno). */
export type QuestionResponse = z.output<typeof responseSchema>;

export const parseAttempt = (raw: unknown): ParseResult<Attempt> =>
  parseVersioned(attemptSchema, raw, ATTEMPT_SCHEMA_VERSION, 'Pokus');

/* ------------------------------ založení ------------------------------ */

export type StartProblem =
  'unverified' | 'no-questions' | 'unknown-section' | 'time-limit-unverified';

/** Oddíly, které režim použije, nebo důvod, proč nejde spustit. */
function sectionsFor(
  test: TestDefinition,
  mode: AttemptMode,
  sectionId: string | null,
): { sections: TestSection[] } | { problem: StartProblem } {
  if (deriveStatus(test) !== 'ready')
    return { problem: test.metadata.verified ? 'no-questions' : 'unverified' };
  const ordered = [...test.sections]
    .sort((a, b) => a.order - b.order)
    .filter((s) => s.questions.length > 0);
  const sections = mode === 'full_test' ? ordered : ordered.filter((s) => s.id === sectionId);
  if (sections.length === 0) return { problem: 'unknown-section' };
  // `null` v definici znamená „limit není ověřen“, ne „bez limitu“.
  if (mode !== 'untimed_practice' && sections.some((s) => s.timeLimitSeconds === null))
    return { problem: 'time-limit-unverified' };
  return { sections };
}

export function startProblem(
  test: TestDefinition,
  mode: AttemptMode,
  sectionId: string | null = null,
): StartProblem | null {
  const r = sectionsFor(test, mode, sectionId);
  return 'problem' in r ? r.problem : null;
}

/** Otázky oddílu v pořadí, se skupinami možností. */
export const snapshotQuestions = (section: TestSection): AttemptQuestion[] =>
  [...section.questions]
    .sort((a, b) => a.order - b.order)
    .map((q) => ({ questionId: q.id, number: q.order, groups: groupsOf(q) }));

/** Nový pokus; první oddíl běží hned (uživatel ho právě potvrdil), další čekají. */
export function createAttempt(
  test: TestDefinition,
  opts: { id: string; mode: AttemptMode; sectionId?: string | null; now: number },
): Attempt {
  const r = sectionsFor(test, opts.mode, opts.sectionId ?? null);
  if ('problem' in r) throw new Error(`Pokus nelze spustit: ${r.problem}`);
  const attempt: Attempt = {
    schemaVersion: ATTEMPT_SCHEMA_VERSION,
    id: opts.id,
    testId: test.id,
    testContentVersion: test.contentVersion,
    testTitle: test.title,
    mode: opts.mode,
    status: 'in_progress',
    startedAt: opts.now,
    finishedAt: null,
    sections: r.sections.map((s) => ({
      sectionId: s.id,
      title: s.title,
      timeLimitSeconds: opts.mode === 'untimed_practice' ? null : s.timeLimitSeconds,
      status: 'pending',
      startedAt: null,
      deadlineAt: null,
      closedAt: null,
      closedBy: null,
      questions: snapshotQuestions(s),
    })),
  };
  return startNextSection(attempt, opts.now);
}

/* ------------------------------ přechody ------------------------------ */

export const activeSection = (a: Attempt): AttemptSection | null =>
  a.status === 'in_progress' ? (a.sections.find((s) => s.status === 'active') ?? null) : null;

/** Oddíl, který čeká na potvrzení uživatele (pauza mezi oddíly). */
export const waitingSection = (a: Attempt): AttemptSection | null =>
  a.status === 'in_progress' && !activeSection(a)
    ? (a.sections.find((s) => s.status === 'pending') ?? null)
    : null;

export const isExpired = (s: AttemptSection, now: number): boolean =>
  s.status === 'active' && s.deadlineAt !== null && now >= s.deadlineAt;

export const remainingMs = (s: AttemptSection, now: number): number | null =>
  s.deadlineAt === null ? null : Math.max(0, s.deadlineAt - now);

/** Zobrazené celé vteřiny (zaokrouhlené nahoru, takže 0:00 znamená konec). */
export const shownSeconds = (s: AttemptSection, now: number): number | null => {
  const ms = remainingMs(s, now);
  return ms === null ? null : Math.ceil(ms / 1000);
};

const replaceSection = (a: Attempt, next: AttemptSection): Attempt => ({
  ...a,
  sections: a.sections.map((s) => (s.sectionId === next.sectionId ? next : s)),
});

/** Spustí čekající oddíl. Běží-li už některý nebo je hotovo, nemění nic (idempotentní). */
export function startNextSection(a: Attempt, now: number): Attempt {
  const next = waitingSection(a);
  if (!next) return a;
  return replaceSection(a, {
    ...next,
    status: 'active',
    startedAt: now,
    deadlineAt: next.timeLimitSeconds === null ? null : now + next.timeLimitSeconds * 1000,
  });
}

/**
 * Ukončí aktivní oddíl; poslední oddíl tím odevzdá pokus. Nevyužitý čas propadá. Po termínu je
 * důvodem vždy vypršení a časem konce termín, ať se na to přijde kdykoli. Už ukončený oddíl se
 * nemění (idempotentní).
 */
export function closeSection(a: Attempt, sectionId: string, now: number): Attempt {
  const s = activeSection(a);
  if (!s || s.sectionId !== sectionId) return a;
  const timeout = isExpired(s, now);
  const closedAt = timeout ? s.deadlineAt! : now;
  const next = replaceSection(a, {
    ...s,
    status: 'closed',
    closedAt,
    closedBy: timeout ? 'timeout' : 'user',
  });
  if (next.sections.some((x) => x.status !== 'closed')) return next;
  return { ...next, status: timeout ? 'auto_submitted' : 'submitted', finishedAt: closedAt };
}

/** Uzavře oddíl, jehož termín uplynul. Další oddíl nikdy sám nespustí. */
export function settleExpired(a: Attempt, now: number): Attempt {
  const s = activeSection(a);
  return s && isExpired(s, now) ? closeSection(a, s.sectionId, now) : a;
}

export const abandonAttempt = (a: Attempt, now: number): Attempt =>
  a.status === 'in_progress' ? { ...a, status: 'abandoned', finishedAt: now } : a;

/* ------------------------------ odpovědi ------------------------------ */

export function emptyResponse(
  attemptId: string,
  sectionId: string,
  questionId: string,
): QuestionResponse {
  return {
    attemptId,
    sectionId,
    questionId,
    answers: {},
    markedForReview: false,
    updatedAt: 0,
  };
}

/** Nastaví nebo zruší (`null`) odpověď jedné skupiny; ostatní skupiny nechá být. */
export function withAnswer(
  r: QuestionResponse,
  groupId: string,
  label: OptionLabel | null,
  now: number,
): QuestionResponse {
  const answers = { ...r.answers };
  if (label === null) delete answers[groupId];
  else answers[groupId] = label;
  return { ...r, answers, updatedAt: now };
}

export type AnswerState = 'empty' | 'partial' | 'answered';

/** Odvozený stav: `partial` = vybraná je jen některá skupina možností. */
export function answerState(q: AttemptQuestion, r: QuestionResponse | undefined): AnswerState {
  const filled = q.groups.filter((g) => r?.answers[g.id] !== undefined).length;
  if (filled === 0) return 'empty';
  return filled === q.groups.length ? 'answered' : 'partial';
}

export interface AnswerSummary {
  total: number;
  answered: number;
  empty: AttemptQuestion[];
  partial: AttemptQuestion[];
  marked: AttemptQuestion[];
}

export function summarize(
  questions: readonly AttemptQuestion[],
  responses: ReadonlyMap<string, QuestionResponse>,
): AnswerSummary {
  const by = (state: AnswerState) =>
    questions.filter((q) => answerState(q, responses.get(q.questionId)) === state);
  return {
    total: questions.length,
    answered: by('answered').length,
    empty: by('empty'),
    partial: by('partial'),
    marked: questions.filter((q) => responses.get(q.questionId)?.markedForReview),
  };
}

/**
 * Proč odpověď nejde uložit (`null` = jde). Rozhoduje čas kliknutí (`updatedAt`), takže odpověď
 * zvolená před termínem projde, i když se zapisuje těsně po něm.
 */
export function responseProblem(a: Attempt, r: QuestionResponse): string | null {
  if (r.attemptId !== a.id) return 'Odpověď patří k jinému pokusu.';
  const s = activeSection(a);
  if (!s || s.sectionId !== r.sectionId) return 'Oddíl už není otevřený.';
  if (isExpired(s, r.updatedAt)) return 'Čas oddílu vypršel.';
  const q = s.questions.find((x) => x.questionId === r.questionId);
  if (!q) return 'Otázka nepatří do oddílu.';
  for (const [groupId, label] of Object.entries(r.answers))
    if (!q.groups.find((g) => g.id === groupId)?.options.includes(label))
      return 'Odpověď není mezi možnostmi otázky.';
  return null;
}
