import { z } from 'zod';
import { idSchema } from './ids';
import { parseVersioned, type ParseResult } from './parse';

export const CATALOG_SCHEMA_VERSION = 1;

/** Cesta k definici testu vůči kořeni obsahu (viz ARCHITECTURE.md, sekce 3). */
export function definitionPathFor(testId: string): string {
  return `./tests/${testId}/test.json`;
}

export const catalogSchema = z
  .strictObject({
    schemaVersion: z.literal(CATALOG_SCHEMA_VERSION),
    tests: z.array(z.strictObject({ id: idSchema, definition: z.string() })),
  })
  .superRefine((catalog, ctx) => {
    const seen = new Set<string>();
    catalog.tests.forEach((entry, index) => {
      if (seen.has(entry.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['tests', index, 'id'],
          message: 'Duplicitní id testu v katalogu.',
        });
      }
      seen.add(entry.id);
      if (entry.definition !== definitionPathFor(entry.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['tests', index, 'definition'],
          message: `Cesta musí být přesně „${definitionPathFor(entry.id)}“.`,
        });
      }
    });
  });

export type Catalog = z.output<typeof catalogSchema>;
export type CatalogEntry = Catalog['tests'][number];

export function parseCatalog(raw: unknown): ParseResult<Catalog> {
  return parseVersioned(catalogSchema, raw, CATALOG_SCHEMA_VERSION, 'catalog.json');
}
