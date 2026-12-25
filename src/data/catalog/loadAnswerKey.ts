import { parseAnswerKey, type AnswerKey } from '../../domain/answerKey';
import type { ValidCatalogItem } from '../../domain/catalogItem';
import { resolveWithin } from '../../domain/contentPath';
import { fetchJson, type FetchFn } from './loadCatalog';

/**
 * Stáhne klíč odpovědí. Volá ho jen vyhodnocení odevzdaného pokusu (`evaluateFinished`); katalog
 * ani obrazovky testu klíč nikdy nenačítají. Chyby neobsahují nic z obsahu souboru.
 */
export async function loadAnswerKey(
  item: ValidCatalogItem,
  fetchFn: FetchFn = (input, init) => fetch(input, init),
): Promise<AnswerKey> {
  const file = item.test.answerKey?.file;
  const url = file && resolveWithin(new URL(item.baseUrl), file);
  if (!url) throw new Error('Test nemá platnou cestu ke klíči odpovědí.');
  const parsed = parseAnswerKey(await fetchJson(fetchFn, url));
  if (!parsed.ok) throw new Error('Soubor klíče nemá platný tvar.');
  return parsed.data;
}
