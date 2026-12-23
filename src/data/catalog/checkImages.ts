import type { ValidCatalogItem } from '../../domain/catalogItem';
import { resolveWithin } from '../../domain/contentPath';
import { flattenQuestions } from '../../domain/testDefinition';
import type { FetchFn } from './loadCatalog';

export interface MissingImage {
  questionId: string;
  image: string;
  reason: string;
}

export interface ImageCheckResult {
  checked: number;
  missing: MissingImage[];
}

/** URL obrázku otázky, nebo `null`, pokud cesta uniká z adresáře testu. */
export function questionImageUrl(item: ValidCatalogItem, image: string): URL | null {
  return resolveWithin(new URL(item.baseUrl), image);
}

/**
 * Ověří existenci obrázků testu. Spouští se na vyžádání (nikoli při načtení katalogu).
 * Odpověď s jiným typem než `image/*` (např. SPA fallback `index.html`) se bere jako chybějící.
 */
export async function checkImages(
  item: ValidCatalogItem,
  fetchFn: FetchFn = (input, init) => fetch(input, init),
  concurrency = 6,
): Promise<ImageCheckResult> {
  const questions = flattenQuestions(item.test);
  const missing: MissingImage[] = [];
  let next = 0;

  async function worker() {
    while (next < questions.length) {
      const { question } = questions[next++]!;
      const url = questionImageUrl(item, question.image);
      const fail = (reason: string) =>
        missing.push({ questionId: question.id, image: question.image, reason });
      if (!url) {
        fail('Neplatná cesta.');
        continue;
      }
      try {
        let response = await fetchFn(url.href, { method: 'HEAD' });
        if (response.status === 405 || response.status === 501) response = await fetchFn(url.href);
        if (!response.ok) fail(`HTTP ${response.status}`);
        else if (!(response.headers.get('content-type') ?? '').startsWith('image/')) {
          fail('Soubor není obrázek.');
        }
      } catch {
        fail('Síťová chyba.');
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, questions.length) }, worker));
  missing.sort((a, b) => a.questionId.localeCompare(b.questionId));
  return { checked: questions.length, missing };
}
