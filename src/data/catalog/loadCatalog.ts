import { parseCatalog } from '../../domain/catalog';
import { deriveStatus, type CatalogItem } from '../../domain/catalogItem';
import { resolveWithin } from '../../domain/contentPath';
import { parseTestDefinition } from '../../domain/testDefinition';

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export interface LoadCatalogOptions {
  /** Absolutní URL `catalog.json`. */
  catalogUrl: URL;
  fetchFn?: FetchFn;
}

/** Selhání celého katalogu (např. chybí catalog.json). Selhání jednoho testu to není. */
export class CatalogLoadError extends Error {
  readonly details: string[];
  constructor(message: string, details: string[] = []) {
    super(message);
    this.name = 'CatalogLoadError';
    this.details = details;
  }
}

/**
 * Kořen obsahu = nadřazený adresář adresáře s `catalog.json`
 * (`<root>/tests/catalog.json`). Cesty `definition` se resolvují vůči němu.
 */
export function contentRootFor(catalogUrl: URL): URL {
  return new URL('../', catalogUrl);
}

/**
 * Určí URL katalogu relativně k `BASE_URL`, aby fungovalo v kořeni i v podadresáři.
 * `VITE_CATALOG_URL` se používá jen ve vývojovém režimu s fixtures.
 */
export function resolveCatalogUrl(
  baseUrl: string = import.meta.env.BASE_URL,
  documentBase: string = document.baseURI,
  override: string | undefined = import.meta.env.VITE_CATALOG_URL,
): URL {
  const base = new URL(baseUrl, documentBase);
  return new URL(override ?? 'tests/catalog.json', base);
}

export async function fetchJson(fetchFn: FetchFn, url: URL): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchFn(url.href, { cache: 'no-cache' });
  } catch {
    throw new Error('Soubor se nepodařilo stáhnout (síťová chyba).');
  }
  if (!response.ok) throw new Error(`Soubor není dostupný (HTTP ${response.status}).`);
  const text = await response.text();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error('Soubor není platný JSON (nebo neexistuje).');
  }
}

export async function loadCatalog(options: LoadCatalogOptions): Promise<CatalogItem[]> {
  const fetchFn: FetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
  const { catalogUrl } = options;
  const contentRoot = contentRootFor(catalogUrl);

  let rawCatalog: unknown;
  try {
    rawCatalog = await fetchJson(fetchFn, catalogUrl);
  } catch (error) {
    throw new CatalogLoadError('Katalog testů (catalog.json) se nepodařilo načíst.', [
      error instanceof Error ? error.message : String(error),
    ]);
  }
  const catalog = parseCatalog(rawCatalog);
  if (!catalog.ok) {
    throw new CatalogLoadError('Katalog testů (catalog.json) má neplatný obsah.', catalog.errors);
  }

  // Každý test se načítá izolovaně; chyba jednoho nesmí shodit ostatní.
  const settled = await Promise.allSettled(
    catalog.data.tests.map((entry) => loadOne(fetchFn, contentRoot, entry.id, entry.definition)),
  );
  return settled.map((result, index) => {
    if (result.status === 'fulfilled') return result.value;
    const entry = catalog.data.tests[index]!;
    return invalid(entry.id, '', [`Neočekávaná chyba: ${String(result.reason)}`]);
  });
}

function invalid(id: string, baseUrl: string, diagnostics: string[]): CatalogItem {
  return { id, status: 'invalid', test: null, baseUrl, diagnostics };
}

async function loadOne(
  fetchFn: FetchFn,
  contentRoot: URL,
  id: string,
  definition: string,
): Promise<CatalogItem> {
  const testsDir = new URL(`tests/${id}/`, contentRoot);
  const definitionUrl = resolveWithin(contentRoot, definition);
  if (!definitionUrl || !definitionUrl.href.startsWith(testsDir.href)) {
    return invalid(id, testsDir.href, ['Cesta k definici testu vede mimo adresář testu.']);
  }

  let raw: unknown;
  try {
    raw = await fetchJson(fetchFn, definitionUrl);
  } catch (error) {
    return invalid(id, testsDir.href, [error instanceof Error ? error.message : String(error)]);
  }

  const parsed = parseTestDefinition(raw);
  if (!parsed.ok) return invalid(id, testsDir.href, parsed.errors);
  if (parsed.data.id !== id) {
    return invalid(id, testsDir.href, [
      `Id v test.json („${parsed.data.id}“) neodpovídá id v katalogu („${id}“).`,
    ]);
  }
  return {
    id,
    status: deriveStatus(parsed.data),
    test: parsed.data,
    baseUrl: testsDir.href,
    diagnostics: [],
  };
}
