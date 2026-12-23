import { isValid } from '../../domain/catalogItem';
import { rawTestJson } from '../../test/fixtures';
import { checkImages, questionImageUrl } from './checkImages';
import {
  CatalogLoadError,
  contentRootFor,
  loadCatalog,
  resolveCatalogUrl,
  type FetchFn,
} from './loadCatalog';

const ORIGIN = 'https://example.test/osp/';
const CATALOG = new URL(`${ORIGIN}tests/catalog.json`);

type Files = Record<string, unknown>;

function fakeFetch(files: Files): FetchFn & { calls: string[] } {
  const calls: string[] = [];
  const fn = (async (url: string) => {
    calls.push(url);
    const file = files[url];
    if (file === undefined) return new Response('nenalezeno', { status: 404 });
    if (typeof file === 'function') return (file as () => Response)();
    const body = typeof file === 'string' ? file : JSON.stringify(file);
    return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
  }) as FetchFn & { calls: string[] };
  fn.calls = calls;
  return fn;
}

const testJson = (id: string, patch: (r: any) => void = () => {}) => {
  const raw: any = rawTestJson();
  raw.id = id;
  patch(raw);
  return raw;
};
const catalogOf = (...ids: string[]) => ({
  schemaVersion: 1,
  tests: ids.map((id) => ({ id, definition: `./tests/${id}/test.json` })),
});
const defUrl = (id: string) => `${ORIGIN}tests/${id}/test.json`;

describe('resolveCatalogUrl a contentRoot', () => {
  it('respektuje BASE_URL v kořeni i podadresáři', () => {
    expect(resolveCatalogUrl('./', 'https://h.test/app/index.html', undefined).href).toBe(
      'https://h.test/app/tests/catalog.json',
    );
    expect(resolveCatalogUrl('/osp/', 'https://h.test/osp/', undefined).href).toBe(
      'https://h.test/osp/tests/catalog.json',
    );
    expect(resolveCatalogUrl('./', 'https://h.test/', 'dev-fixtures/tests/catalog.json').href).toBe(
      'https://h.test/dev-fixtures/tests/catalog.json',
    );
  });
  it('kořen obsahu je nadřazený adresář adresáře katalogu', () => {
    expect(contentRootFor(CATALOG).href).toBe(ORIGIN);
  });
});

describe('loadCatalog', () => {
  it('prázdný katalog → prázdný seznam', async () => {
    const f = fakeFetch({ [CATALOG.href]: catalogOf() });
    expect(await loadCatalog({ catalogUrl: CATALOG, fetchFn: f })).toEqual([]);
  });

  it('načte validní test jako ready', async () => {
    const f = fakeFetch({ [CATALOG.href]: catalogOf('t1'), [defUrl('t1')]: testJson('t1') });
    const [item] = await loadCatalog({ catalogUrl: CATALOG, fetchFn: f });
    expect(item?.status).toBe('ready');
    expect(item && isValid(item) && item.baseUrl).toBe(`${ORIGIN}tests/t1/`);
  });

  it('test bez otázek je „upcoming“', async () => {
    const f = fakeFetch({
      [CATALOG.href]: catalogOf('t1'),
      [defUrl('t1')]: testJson('t1', (r) => r.sections.forEach((s: any) => (s.questions = []))),
    });
    const [item] = await loadCatalog({ catalogUrl: CATALOG, fetchFn: f });
    expect(item?.status).toBe('upcoming');
  });

  it('test s neověřenými metadaty (verified: false) je „upcoming“, i když má otázky', async () => {
    const files: Files = {
      [CATALOG.href]: catalogOf('synthetic-a', 'synthetic-b'),
      [`${ORIGIN}tests/synthetic-a/test.json`]: testJson(
        'synthetic-a',
        (r) => (r.metadata.verified = false),
      ),
      [`${ORIGIN}tests/synthetic-b/test.json`]: testJson('synthetic-b'),
    };
    const items = await loadCatalog({ catalogUrl: CATALOG, fetchFn: fakeFetch(files) });
    expect(items.map((i) => [i.id, i.status])).toEqual([
      ['synthetic-a', 'upcoming'],
      ['synthetic-b', 'ready'],
    ]);
  });

  it('izoluje chyby: špatný JSON, 404, neznámá verze, nesoulad id, porušení schématu', async () => {
    const f = fakeFetch({
      [CATALOG.href]: catalogOf('ok', 'bad-json', 'missing', 'old-ver', 'wrong-id', 'bad-schema'),
      [defUrl('ok')]: testJson('ok'),
      [defUrl('bad-json')]: '{ tohle není json',
      [defUrl('old-ver')]: testJson('old-ver', (r) => (r.schemaVersion = 99)),
      [defUrl('wrong-id')]: testJson('jine-id'),
      [defUrl('bad-schema')]: testJson('bad-schema', (r) => {
        r.sections[0].questions[0].correctAnswer = 'A';
      }),
    });
    const items = await loadCatalog({ catalogUrl: CATALOG, fetchFn: f });
    const by = Object.fromEntries(items.map((i) => [i.id, i]));
    expect(by['ok']?.status).toBe('ready');
    expect(by['bad-json']?.status).toBe('invalid');
    expect(by['bad-json']?.diagnostics[0]).toMatch(/JSON/);
    expect(by['missing']?.diagnostics[0]).toMatch(/HTTP 404/);
    expect(by['old-ver']?.diagnostics[0]).toMatch(/verze schématu/);
    expect(by['wrong-id']?.diagnostics[0]).toMatch(/neodpovídá/);
    expect(by['bad-schema']?.status).toBe('invalid');
    expect(items).toHaveLength(6);
  });

  it('síťová chyba jednoho testu nezastaví ostatní', async () => {
    const f = fakeFetch({
      [CATALOG.href]: catalogOf('ok', 'net'),
      [defUrl('ok')]: testJson('ok'),
      [defUrl('net')]: () => {
        throw new TypeError('Failed to fetch');
      },
    });
    const items = await loadCatalog({ catalogUrl: CATALOG, fetchFn: f });
    expect(items.map((i) => i.status)).toEqual(['ready', 'invalid']);
  });

  it('chybějící nebo poškozený catalog.json vyhodí CatalogLoadError', async () => {
    await expect(
      loadCatalog({ catalogUrl: CATALOG, fetchFn: fakeFetch({}) }),
    ).rejects.toBeInstanceOf(CatalogLoadError);
    await expect(
      loadCatalog({
        catalogUrl: CATALOG,
        fetchFn: fakeFetch({ [CATALOG.href]: { schemaVersion: 7, tests: [] } }),
      }),
    ).rejects.toThrow(/neplatný obsah/);
  });

  it('katalog s cestou mimo adresář testu je odmítnut (schéma)', async () => {
    const f = fakeFetch({
      [CATALOG.href]: { schemaVersion: 1, tests: [{ id: 'x', definition: '../../etc/passwd' }] },
    });
    await expect(loadCatalog({ catalogUrl: CATALOG, fetchFn: f })).rejects.toBeInstanceOf(
      CatalogLoadError,
    );
  });

  it('NIKDY nenačítá answer-key.json ani explanations.json', async () => {
    const f = fakeFetch({
      [CATALOG.href]: catalogOf('t1'),
      [defUrl('t1')]: testJson('t1', (r) => {
        r.answerKey = { file: 'answer-key.json', status: 'verified' };
        r.explanations = { file: 'explanations.json' };
      }),
    });
    const [item] = await loadCatalog({ catalogUrl: CATALOG, fetchFn: f });
    expect(item?.status).toBe('ready');
    if (item && isValid(item)) await checkImages(item, f);
    expect(f.calls.some((u) => /answer-key|explanations|\.draft\./.test(u))).toBe(false);
  });

  it('funguje i v podadresáři nasazení', async () => {
    const sub = new URL('https://h.test/a/b/tests/catalog.json');
    const f = fakeFetch({
      [sub.href]: catalogOf('t1'),
      'https://h.test/a/b/tests/t1/test.json': testJson('t1'),
    });
    const [item] = await loadCatalog({ catalogUrl: sub, fetchFn: f });
    expect(item?.status).toBe('ready');
  });
});

describe('checkImages', () => {
  const imgResponse = () =>
    new Response('x', { status: 200, headers: { 'content-type': 'image/png' } });

  async function item() {
    const f = fakeFetch({ [CATALOG.href]: catalogOf('t1'), [defUrl('t1')]: testJson('t1') });
    const [it] = await loadCatalog({ catalogUrl: CATALOG, fetchFn: f });
    if (!it || !isValid(it)) throw new Error('fixture');
    return it;
  }

  it('všechny obrázky existují', async () => {
    const it = await item();
    const f = fakeFetch({
      [`${ORIGIN}tests/t1/questions/sq-1.png`]: imgResponse,
      [`${ORIGIN}tests/t1/questions/sq-2.png`]: imgResponse,
      [`${ORIGIN}tests/t1/questions/sq-3.png`]: imgResponse,
    });
    expect(await checkImages(it, f)).toEqual({ checked: 3, missing: [] });
  });

  it('hlásí chybějící obrázek i SPA fallback vracející HTML', async () => {
    const it = await item();
    const f = fakeFetch({
      [`${ORIGIN}tests/t1/questions/sq-1.png`]: imgResponse,
      [`${ORIGIN}tests/t1/questions/sq-2.png`]: () =>
        new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }),
    });
    const r = await checkImages(it, f);
    expect(r.missing.map((m) => m.questionId)).toEqual(['sq-2', 'sq-3']);
    expect(r.missing[0]?.reason).toMatch(/není obrázek/);
    expect(r.missing[1]?.reason).toMatch(/404/);
  });

  it('questionImageUrl resolvuje vůči adresáři testu', async () => {
    const it = await item();
    expect(questionImageUrl(it, 'questions/a.png')?.href).toBe(`${ORIGIN}tests/t1/questions/a.png`);
    expect(questionImageUrl(it, '../t2/questions/a.png')).toBeNull();
  });
});
