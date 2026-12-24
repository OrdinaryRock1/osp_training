import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { definitionPathFor, type Catalog } from '../../src/domain/catalog';

/**
 * Sestaví `tests/catalog.json` z adresářů `tests/<id>/test.json`. Katalog není v gitu (obsah testů
 * také ne), takže čistý klon dostane prázdný katalog. Vadné testy se nevynechávají: ohlásí je
 * validátor a aplikace.
 */
export async function generateCatalog(publicDir: string): Promise<Catalog> {
  const testsDir = join(publicDir, 'tests');
  await mkdir(testsDir, { recursive: true });
  const ids: string[] = [];
  for (const entry of await readdir(testsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const hasDefinition = await stat(join(testsDir, entry.name, 'test.json')).then(
      (s) => s.isFile(),
      () => false,
    );
    if (hasDefinition) ids.push(entry.name);
  }
  const catalog: Catalog = {
    schemaVersion: 1,
    tests: ids.sort().map((id) => ({ id, definition: definitionPathFor(id) })),
  };
  await writeFile(join(testsDir, 'catalog.json'), `${JSON.stringify(catalog, null, 2)}\n`, 'utf8');
  return catalog;
}
