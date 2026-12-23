import { z } from 'zod';
import { idSchema, nonEmptyString } from './ids';
import { parseVersioned, type ParseResult } from './parse';

export const EXPLANATIONS_SCHEMA_VERSION = 1;

export const explanationsSchema = z.strictObject({
  schemaVersion: z.literal(EXPLANATIONS_SCHEMA_VERSION),
  testId: idSchema,
  testContentVersion: nonEmptyString,
  /** Texty se zobrazují výhradně jako prostý text. */
  items: z.record(idSchema, z.strictObject({ text: z.string().trim().min(1).max(5000) })),
});

export type Explanations = z.output<typeof explanationsSchema>;

export function parseExplanations(raw: unknown): ParseResult<Explanations> {
  return parseVersioned(explanationsSchema, raw, EXPLANATIONS_SCHEMA_VERSION, 'explanations.json');
}
