// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkAnswerKey, parseAnswerKey } from '../../src/domain/answerKey';
import { isValid } from '../../src/domain/catalogItem';
import { parseTestDefinition } from '../../src/domain/testDefinition';
import { checkImages } from '../../src/data/catalog/checkImages';
import { loadCatalog, type FetchFn } from '../../src/data/catalog/loadCatalog';
import { validateContent } from '../content/validateContent';

const root = resolve('dev-fixtures');
const base = 'https://example.test/__dev-fixtures__/';

/** Skutečné soubory z `dev-fixtures/` servírované přes náhradu `fetch`. */
const fetchFn: FetchFn = async (url, init) => {
  const path = resolve(root, url.replace(base, ''));
  try {
    const data = await readFile(path);
    const type = path.endsWith('.png') ? 'image/png' : 'application/json';
    return new Response(init?.method === 'HEAD' ? null : data, {
      status: 200,
      headers: { 'content-type': type },
    });
  } catch {
    return new Response('', { status: 404 });
  }
};

describe('syntetická vývojová data (dev-fixtures)', () => {
  it('skutečný načítač zobrazí dobré testy a izoluje chybné', async () => {
    const items = await loadCatalog({ catalogUrl: new URL(`${base}tests/catalog.json`), fetchFn });
    const status = Object.fromEntries(items.map((i) => [i.id, i.status]));
    expect(status).toEqual({
      'synthetic-importer-demo': 'ready',
      'synthetic-upcoming': 'upcoming',
      'synthetic-unverified': 'upcoming', // má otázky, ale neověřená metadata
      'synthetic-broken-json': 'invalid',
      'synthetic-bad-version': 'invalid',
      'synthetic-missing-images': 'ready',
      'synthetic-bad-path': 'invalid',
    });
    const byId = Object.fromEntries(items.map((i) => [i.id, i]));
    expect(byId['synthetic-broken-json']?.diagnostics[0]).toMatch(/JSON/);
    expect(byId['synthetic-bad-version']?.diagnostics[0]).toMatch(/verze schématu/);
    expect(byId['synthetic-bad-path']?.diagnostics.join(' ')).toMatch(/image: .*\.\./);
  });

  it('kontrola obrázků: demo má všechny, „missing-images“ chybí', async () => {
    const items = await loadCatalog({ catalogUrl: new URL(`${base}tests/catalog.json`), fetchFn });
    const demo = items.find((i) => i.id === 'synthetic-importer-demo');
    const missing = items.find((i) => i.id === 'synthetic-missing-images');
    if (!demo || !isValid(demo) || !missing || !isValid(missing)) throw new Error('fixture');
    expect(await checkImages(demo, fetchFn)).toEqual({ checked: 3, missing: [] });
    expect((await checkImages(missing, fetchFn)).missing).toHaveLength(1);
  });

  it('demo test (vyrobený importní pipeline) má použitelný ověřený klíč', async () => {
    const test = parseTestDefinition(
      JSON.parse(await readFile(resolve(root, 'tests/synthetic-importer-demo/test.json'), 'utf8')),
    );
    const key = parseAnswerKey(
      JSON.parse(
        await readFile(resolve(root, 'tests/synthetic-importer-demo/answer-key.json'), 'utf8'),
      ),
    );
    if (!test.ok || !key.ok) throw new Error('fixture');
    expect(checkAnswerKey(test.data, key.data).usable).toBe(true);
  });

  it('validátor u demo testu nehlásí nic; chyby jsou jen u záměrně chybných', async () => {
    const report = await validateContent(root, { allowSynthetic: true });
    const errors = report.issues.filter((i) => i.level === 'error');
    expect(errors.filter((e) => e.path.includes('synthetic-importer-demo'))).toEqual([]);
    expect(new Set(errors.map((e) => e.path.split('/')[1]))).toEqual(
      new Set([
        'synthetic-broken-json',
        'synthetic-bad-version',
        'synthetic-missing-images',
        'synthetic-bad-path',
      ]),
    );
  });
});
