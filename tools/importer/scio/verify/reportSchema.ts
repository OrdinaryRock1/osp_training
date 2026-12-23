import { z } from 'zod';

export const findingSchema = z.strictObject({
  check: z.string(),
  level: z.enum(['FAIL', 'REVIEW']),
  message: z.string(),
});

export const verifyReportSchema = z.strictObject({
  schemaVersion: z.literal(1),
  testId: z.string(),
  tool: z.string(),
  pdfSha256: z.string(),
  manifestSha256: z.string(),
  irSha256: z.string().nullable(),
  summary: z.strictObject({
    pass: z.number(),
    fail: z.number(),
    review: z.number(),
    total: z.number(),
  }),
  limits: z.array(z.string()),
  pageFindings: z.array(z.strictObject({ page: z.number(), findings: z.array(findingSchema) })),
  questions: z.array(
    z.strictObject({
      number: z.number(),
      id: z.string(),
      status: z.enum(['PASS', 'FAIL', 'REVIEW']),
      findings: z.array(findingSchema),
      pngSha256: z.string().nullable(),
      htmlSha256: z.string().nullable(),
    }),
  ),
});
export type VerifyReport = z.output<typeof verifyReportSchema>;
export type Finding = z.output<typeof findingSchema>;
export type QuestionStatus = 'PASS' | 'FAIL' | 'REVIEW';

/**
 * Uzavření nálezů REVIEW. Soubor vytváří výhradně uživatel (nástroje vytvářejí jen šablonu
 * se stavem `TODO`). Platí jen pro zprávu s uvedeným hashem; po jakékoli změně se musí potvrdit znovu.
 */
export const resolutionsSchema = z.strictObject({
  schemaVersion: z.literal(1),
  testId: z.string(),
  reportSha256: z.string(),
  questions: z.record(z.string(), z.enum(['TODO', 'accepted'])),
  pages: z.record(z.string(), z.enum(['TODO', 'accepted'])),
});
export type Resolutions = z.output<typeof resolutionsSchema>;
