import { z } from 'zod';
import { idSchema, isoDateTime, nonEmptyString } from './ids';
import { parseVersioned, type ParseResult } from './parse';
import {
  flattenQuestions,
  optionLabelSchema,
  type OptionLabel,
  type TestDefinition,
} from './testDefinition';

export const ANSWER_KEY_SCHEMA_VERSION = 1;
export const DRAFT_SCHEMA_VERSION = 1;
export const CONFIRMATIONS_SCHEMA_VERSION = 1;

/* ------------------------------------------------------------------ */
/* answer-key.json                                                     */
/* ------------------------------------------------------------------ */

export const answerKeySchema = z
  .strictObject({
    schemaVersion: z.literal(ANSWER_KEY_SCHEMA_VERSION),
    testId: idSchema,
    /** `contentVersion` testu, vůči kterému byl klíč ověřen. */
    testContentVersion: nonEmptyString,
    keyVersion: nonEmptyString,
    status: z.enum(['unverified', 'verified']),
    verifiedAt: isoDateTime.nullable(),
    /** Jedna odpověď, nebo u otázky se skupinami možností odpověď za každou skupinu. */
    answers: z.record(
      idSchema,
      z.union([optionLabelSchema, z.record(idSchema, optionLabelSchema)]),
    ),
  })
  .superRefine((key, ctx) => {
    if (key.status === 'verified' && key.verifiedAt === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['verifiedAt'],
        message: 'Ověřený klíč musí mít čas ověření.',
      });
    }
    if (key.status === 'unverified' && key.verifiedAt !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['verifiedAt'],
        message: 'Neověřený klíč nesmí mít čas ověření.',
      });
    }
  });

export type AnswerKey = z.output<typeof answerKeySchema>;

export function parseAnswerKey(raw: unknown): ParseResult<AnswerKey> {
  return parseVersioned(answerKeySchema, raw, ANSWER_KEY_SCHEMA_VERSION, 'answer-key.json');
}

export interface KeyCoverage {
  total: number;
  covered: number;
  /** Otázky testu, které klíč neobsahuje. */
  missing: string[];
  /** Otázky v klíči, které v testu neexistují. */
  unknown: string[];
}

export interface KeyCheck {
  /** Klíč lze použít k vyhodnocení. Pravidlo je záměrně konzervativní. */
  usable: boolean;
  /** Důvody, proč klíč nelze použít (prázdné, pokud je použitelný). */
  reasons: string[];
  coverage: KeyCoverage | null;
}

/**
 * Pravidlo použitelnosti klíče. Klíč je použitelný jen tehdy, když:
 *  1. test i klíč mají stav `verified`,
 *  2. `testId` a `testContentVersion` klíče odpovídají testu,
 *  3. každá odpověď patří k existující otázce a je jednou z jejích možností,
 *  4. klíč pokrývá všechny otázky testu.
 * Částečný klíč se nikdy nepoužije. Důvody nikdy neobsahují písmeno odpovědi (jdou do logu i UI).
 */
export function checkAnswerKey(test: TestDefinition, key: AnswerKey | null): KeyCheck {
  const reasons: string[] = [];

  if (!test.answerKey) {
    return { usable: false, reasons: ['Klíč odpovědí není k dispozici.'], coverage: null };
  }
  if (test.answerKey.status !== 'verified') {
    reasons.push('Definice testu neoznačuje klíč jako ověřený.');
  }
  if (!key) {
    reasons.push('Soubor klíče odpovědí nebyl načten.');
    return { usable: false, reasons, coverage: null };
  }
  if (key.status !== 'verified') reasons.push('Klíč odpovědí není ověřený.');
  if (key.testId !== test.id) reasons.push('Klíč patří k jinému testu.');
  if (key.testContentVersion !== test.contentVersion) {
    reasons.push('Klíč byl ověřen vůči jiné verzi obsahu testu.');
  }

  const questions = new Map(flattenQuestions(test).map((q) => [q.question.id, q.question]));
  const missing: string[] = [];
  for (const id of questions.keys()) if (!(id in key.answers)) missing.push(id);
  const unknown: string[] = [];
  for (const [id, answer] of Object.entries(key.answers)) {
    const question = questions.get(id);
    if (!question) {
      unknown.push(id);
      continue;
    }
    const groups = question.optionGroups;
    if (!groups) {
      if (typeof answer !== 'string') {
        reasons.push(`Otázka ${id} nemá skupiny možností, klíč ale uvádí odpovědi po skupinách.`);
      } else if (!question.options.includes(answer)) {
        reasons.push(`Odpověď v klíči u otázky ${id} není mezi jejími možnostmi.`);
      }
      continue;
    }
    if (typeof answer === 'string') {
      reasons.push(`Otázka ${id} má skupiny možností, klíč ale uvádí jedinou odpověď.`);
      continue;
    }
    for (const group of groups) {
      const value = answer[group.id];
      if (value === undefined)
        reasons.push(`Klíč u otázky ${id} nemá odpověď pro skupinu ${group.id}.`);
      else if (!group.options.includes(value)) {
        reasons.push(`Odpověď v klíči u otázky ${id} není ve skupině ${group.id}.`);
      }
    }
    for (const groupId of Object.keys(answer)) {
      if (!groups.some((g) => g.id === groupId)) {
        reasons.push(`Klíč u otázky ${id} obsahuje neznámou skupinu ${groupId}.`);
      }
    }
  }
  if (missing.length) reasons.push(`Klíč nepokrývá ${missing.length} z ${questions.size} otázek.`);
  if (unknown.length) reasons.push(`Klíč obsahuje ${unknown.length} neznámých otázek.`);

  return {
    usable: reasons.length === 0,
    reasons,
    coverage: {
      total: questions.size,
      covered: questions.size - missing.length,
      missing,
      unknown,
    },
  };
}

/* ------------------------------------------------------------------ */
/* answer-key.draft.json (jen lokální importní nástroj)                */
/* ------------------------------------------------------------------ */

export const draftCandidateSchema = z
  .strictObject({
    questionId: idSchema,
    /** Skupina možností; jen u otázky s `optionGroups`. */
    groupId: idSchema.optional(),
    /** `candidate` = právě jedna tučná možnost; `uncertain` = žádná nebo více. */
    state: z.enum(['candidate', 'uncertain']),
    candidate: optionLabelSchema.nullable(),
    boldOptions: z.array(optionLabelSchema),
    /** Signály, které detekci vyvolaly (např. `font-name`). */
    signals: z.array(z.string()),
    note: z
      .string()
      .nullish()
      .transform((v) => v ?? null),
  })
  .superRefine((item, ctx) => {
    if (item.state === 'candidate') {
      if (
        item.candidate === null ||
        item.boldOptions.length !== 1 ||
        item.boldOptions[0] !== item.candidate
      ) {
        ctx.addIssue({
          code: 'custom',
          message: 'Kandidát musí odpovídat právě jedné tučné možnosti.',
        });
      }
    } else if (item.candidate !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['candidate'],
        message: 'Nejistá otázka nesmí mít kandidáta.',
      });
    }
  });

export const draftSchema = z.strictObject({
  schemaVersion: z.literal(DRAFT_SCHEMA_VERSION),
  testId: idSchema,
  generatedAt: isoDateTime,
  candidates: z.array(draftCandidateSchema),
});

export type AnswerKeyDraft = z.output<typeof draftSchema>;

export function parseDraft(raw: unknown): ParseResult<AnswerKeyDraft> {
  return parseVersioned(draftSchema, raw, DRAFT_SCHEMA_VERSION, 'answer-key.draft.json');
}

/* ------------------------------------------------------------------ */
/* Potvrzení kontroly                                                   */
/* ------------------------------------------------------------------ */

/** Jedna odpověď = otázka, nebo u otázky se skupinami dvojice otázka a skupina. */
const answerSlot = (item: { questionId: string; groupId?: string | undefined }) =>
  item.groupId === undefined ? item.questionId : `${item.questionId}/${item.groupId}`;

const uniqueQuestionIds = (items: Array<{ questionId: string }>) =>
  new Set(items.map((i) => i.questionId)).size === items.length;

export const keyConfirmationsSchema = z.strictObject({
  schemaVersion: z.literal(CONFIRMATIONS_SCHEMA_VERSION),
  testId: idSchema,
  items: z
    .array(
      z.strictObject({
        questionId: idSchema,
        /** Povinné u otázky se skupinami možností, jinde nesmí být. */
        groupId: idSchema.optional(),
        /** `confirmed` = odpověď se shoduje s kandidátem; `corrected` = zadal ji uživatel. */
        decision: z.enum(['confirmed', 'corrected']),
        answer: optionLabelSchema,
      }),
    )
    .refine(
      (items) => new Set(items.map(answerSlot)).size === items.length,
      'Otázka nebo skupina je potvrzena vícekrát.',
    ),
});
export type KeyConfirmations = z.output<typeof keyConfirmationsSchema>;

export const contentConfirmationsSchema = z.strictObject({
  schemaVersion: z.literal(CONFIRMATIONS_SCHEMA_VERSION),
  testId: idSchema,
  items: z
    .array(
      z.strictObject({
        questionId: idSchema,
        decision: z.enum(['confirmed', 'needs_fix']),
      }),
    )
    .refine(uniqueQuestionIds, 'Otázka je potvrzena vícekrát.'),
});
export type ContentConfirmations = z.output<typeof contentConfirmationsSchema>;

export function parseKeyConfirmations(raw: unknown): ParseResult<KeyConfirmations> {
  return parseVersioned(
    keyConfirmationsSchema,
    raw,
    CONFIRMATIONS_SCHEMA_VERSION,
    'key-confirmations.json',
  );
}

export function parseContentConfirmations(raw: unknown): ParseResult<ContentConfirmations> {
  return parseVersioned(
    contentConfirmationsSchema,
    raw,
    CONFIRMATIONS_SCHEMA_VERSION,
    'content-confirmations.json',
  );
}

/** Vrací id otázek, které nejsou potvrzeny pro obsah (chybí nebo mají `needs_fix`). */
export function unconfirmedContent(
  questionIds: readonly string[],
  confirmations: ContentConfirmations,
): string[] {
  const confirmed = new Set(
    confirmations.items.filter((i) => i.decision === 'confirmed').map((i) => i.questionId),
  );
  return questionIds.filter((id) => !confirmed.has(id));
}

/* ------------------------------------------------------------------ */
/* Kandidát → ověřený klíč                                              */
/* ------------------------------------------------------------------ */

export interface BuildVerifiedKeyInput {
  test: TestDefinition;
  draft: AnswerKeyDraft;
  confirmations: KeyConfirmations;
  keyVersion: string;
  now: Date;
}

export type BuildKeyResult = { ok: true; key: AnswerKey } | { ok: false; errors: string[] };

/**
 * Jediná cesta, jak vznikne ověřený klíč. Automaticky rozpoznaný kandidát se nikdy
 * nepřevezme sám: každá otázka testu musí být výslovně potvrzena (`confirmed`) nebo
 * opravena (`corrected`), u otázky se skupinami možností každá skupina zvlášť. Do klíče se
 * zapisuje potvrzená odpověď, ne draft. Chyby nikdy neobsahují písmeno odpovědi.
 */
export function buildVerifiedKey(input: BuildVerifiedKeyInput): BuildKeyResult {
  const { test, draft, confirmations, keyVersion, now } = input;
  const errors: string[] = [];

  if (draft.testId !== test.id) errors.push('Draft patří k jinému testu.');
  if (confirmations.testId !== test.id) errors.push('Potvrzení patří k jinému testu.');

  const questions = new Map(flattenQuestions(test).map((q) => [q.question.id, q.question]));
  const drafts = new Map(draft.candidates.map((c) => [answerSlot(c), c]));
  const confirmed = new Map(confirmations.items.map((c) => [answerSlot(c), c]));
  interface Slot {
    questionId: string;
    groupId?: string;
    options: readonly OptionLabel[];
  }
  const slots = [...questions].flatMap(([questionId, question]): Slot[] =>
    question.optionGroups
      ? question.optionGroups.map((g) => ({ questionId, groupId: g.id, options: g.options }))
      : [{ questionId, options: question.options }],
  );

  const known = new Set(slots.map(answerSlot));
  for (const slot of confirmed.keys()) {
    if (!known.has(slot)) errors.push(`Potvrzení se týká neznámé otázky nebo skupiny ${slot}.`);
  }

  const answers: AnswerKey['answers'] = {};
  const unconfirmed: string[] = [];
  for (const { questionId, groupId, options } of slots) {
    const slot = answerSlot({ questionId, groupId });
    const item = confirmed.get(slot);
    if (!item) {
      unconfirmed.push(slot);
      continue;
    }
    if (!options.includes(item.answer)) {
      errors.push(`Potvrzená odpověď u ${slot} není mezi možnostmi.`);
      continue;
    }
    if (item.decision === 'confirmed') {
      const candidate = drafts.get(slot);
      if (!candidate || candidate.state !== 'candidate') {
        errors.push(`Otázka ${slot} nemá kandidáta; odpověď je nutné zadat jako „corrected“.`);
        continue;
      }
      if (candidate.candidate !== item.answer) {
        errors.push(`Potvrzení otázky ${slot} neodpovídá kandidátovi; použijte „corrected“.`);
        continue;
      }
    }
    if (groupId === undefined) answers[questionId] = item.answer;
    else {
      const answer = answers[questionId];
      answers[questionId] = {
        ...(typeof answer === 'object' ? answer : {}),
        [groupId]: item.answer,
      };
    }
  }
  if (unconfirmed.length) {
    errors.push(`Nepotvrzené otázky (${unconfirmed.length}): ${unconfirmed.join(', ')}.`);
  }
  if (errors.length) return { ok: false, errors };

  const key: AnswerKey = {
    schemaVersion: ANSWER_KEY_SCHEMA_VERSION,
    testId: test.id,
    testContentVersion: test.contentVersion,
    keyVersion,
    status: 'verified',
    verifiedAt: now.toISOString(),
    answers,
  };
  const parsed = answerKeySchema.safeParse(key);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((i) => i.message) };
  }
  return { ok: true, key: parsed.data };
}
