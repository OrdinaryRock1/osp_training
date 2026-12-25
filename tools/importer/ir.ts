import { z } from 'zod';
import { idSchema, nonEmptyString, positiveInt } from '../../src/domain/ids';
import { scoringSchema } from '../../src/domain/scoring';
import { optionLabelSchema } from '../../src/domain/testDefinition';

/**
 * Čistá reprezentace testu („IR“). Záměrně NEOBSAHUJE žádnou informaci o písmu, tučnosti
 * ani správné odpovědi: z IR vznikají obrázky otázek, takže z něj nelze nic prozradit.
 * Schéma je přísné, aby se tam takové pole nedalo přidat omylem.
 */
export const IR_SCHEMA_VERSION = 1;

export const cleanDocumentSchema = z.strictObject({
  schemaVersion: z.literal(IR_SCHEMA_VERSION),
  testId: idSchema,
  sections: z.array(z.strictObject({ id: idSchema, title: nonEmptyString, order: positiveInt })),
  questions: z.array(
    z.strictObject({
      id: idSchema,
      sectionId: idSchema,
      order: positiveInt,
      /** Odstavce zadání (prostý text). */
      stem: z.array(z.string().min(1)).min(1),
      options: z
        .array(z.strictObject({ label: optionLabelSchema, text: z.string() }))
        .min(2)
        .refine(
          (o) => new Set(o.map((x) => x.label)).size === o.length,
          'Označení možností se opakuje.',
        ),
      /** Jen u otázek s více samostatnými výběry (např. A–D a E–H). */
      groups: z
        .array(
          z.strictObject({
            id: idSchema,
            options: z.array(optionLabelSchema).min(2),
          }),
        )
        .min(2)
        .optional(),
    }),
  ),
});

export type CleanDocument = z.output<typeof cleanDocumentSchema>;
export type CleanQuestion = CleanDocument['questions'][number];

/** Metadata dodaná uživatelem z ověřeného podkladu. Nic se z PDF nedomýšlí. */
export const metaSchema = z.strictObject({
  schemaVersion: z.literal(1),
  title: nonEmptyString,
  source: nonEmptyString,
  verified: z.boolean(),
  date: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  dateLabel: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  variant: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  /** Ověřené limity po oddílech; chybějící oddíl = limit není ověřen (null). */
  timeLimits: z.record(idSchema, positiveInt).default({}),
  /** Doložené bodování; chybí = není definováno. */
  scoring: scoringSchema.nullish().transform((v) => v ?? null),
});
export type ImportMeta = z.output<typeof metaSchema>;
