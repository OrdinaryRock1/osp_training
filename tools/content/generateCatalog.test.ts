// @vitest-environment node
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { generateCatalog } from './generateCatalog';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'catalog-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const read = async () => JSON.parse(await readFile(join(dir, 'tests', 'catalog.json'), 'utf8'));

describe('generateCatalog', () => {
  it('bez adresáře testů vytvoří prázdný katalog', async () => {
    await generateCatalog(dir);
    expect(await read()).toEqual({ schemaVersion: 1, tests: [] });
  });

  it('zařadí jen adresáře s test.json, seřazené', async () => {
    for (const id of ['b-test', 'a-test', 'bez-definice']) {
      await mkdir(join(dir, 'tests', id), { recursive: true });
      if (id !== 'bez-definice') await writeFile(join(dir, 'tests', id, 'test.json'), '{}');
    }
    await generateCatalog(dir);
    expect((await read()).tests).toEqual([
      { id: 'a-test', definition: './tests/a-test/test.json' },
      { id: 'b-test', definition: './tests/b-test/test.json' },
    ]);
  });
});
