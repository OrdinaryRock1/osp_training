// @vitest-environment node
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCatalog } from '../src/domain/catalog';
import { validateContent } from './content/validateContent';

const publicDir = resolve('public');

describe('produkční obsah (public/)', () => {
  it('prochází validátorem bez povolení syntetických dat', async () => {
    const report = await validateContent(publicDir, { allowSynthetic: false });
    expect(report.issues.filter((i) => i.level === 'error')).toEqual([]);
  });

  it('katalog neobsahuje syntetické testy', async () => {
    const raw = JSON.parse(await readFile(resolve(publicDir, 'tests/catalog.json'), 'utf8'));
    const catalog = parseCatalog(raw);
    expect(catalog.ok).toBe(true);
    if (catalog.ok) expect(catalog.data.tests.filter((t) => /synthetic/i.test(t.id))).toEqual([]);
  });

  it('v public/ není žádné PDF, draft, potvrzení ani pracovní adresář', async () => {
    const walk = async (dir: string): Promise<string[]> =>
      (await readdir(dir, { withFileTypes: true }))
        .flatMap((e) => (e.isDirectory() ? [] : [e.name]))
        .concat(
          ...(await Promise.all(
            (await readdir(dir, { withFileTypes: true }))
              .filter((e) => e.isDirectory())
              .map((e) => walk(resolve(dir, e.name))),
          )),
        );
    const files = await walk(publicDir);
    expect(
      files.filter((f) => /\.pdf$|\.draft\.json$|confirmations|review|source/i.test(f)),
    ).toEqual([]);
  });

  it('syntetická data jsou mimo public/ a .gitignore chrání pracovní soubory', async () => {
    const gitignore = await readFile(resolve('.gitignore'), 'utf8');
    for (const pattern of ['tools/work/', '*.pdf', '*.draft.json'])
      expect(gitignore).toContain(pattern);
  });
});
