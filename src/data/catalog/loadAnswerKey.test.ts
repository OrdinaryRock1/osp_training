import { deriveStatus, type ValidCatalogItem } from '../../domain/catalogItem';
import { makeScoredTest, makeTimedKey } from '../../test/fixtures';
import { loadAnswerKey } from './loadAnswerKey';

const test = makeScoredTest();
const item = {
  id: test.id,
  status: deriveStatus(test),
  test,
  baseUrl: `https://h.test/tests/${test.id}/`,
  diagnostics: [],
} as ValidCatalogItem;
const respond = (body: string, status = 200) =>
  vi.fn<(url: string) => Promise<Response>>(async () => new Response(body, { status }));

describe('loadAnswerKey', () => {
  it('stáhne a ověří klíč z adresáře testu', async () => {
    const fetchFn = respond(JSON.stringify(makeTimedKey()));
    expect((await loadAnswerKey(item, fetchFn)).keyVersion).toBe('k1');
    expect(fetchFn.mock.calls[0]![0]).toBe('https://h.test/tests/synthetic-timed/answer-key.json');
  });

  it('chyby necitují obsah souboru', async () => {
    for (const body of [
      '{"answers":{"TAJNE"',
      JSON.stringify({ ...makeTimedKey(), answers: { 'tq-1': 'TAJNE' } }),
    ]) {
      const error = await loadAnswerKey(item, respond(body)).catch((e: unknown) => String(e));
      expect(error).toMatch(/platný/);
      expect(error).not.toMatch(/TAJNE|tq-1/);
    }
    await expect(loadAnswerKey(item, respond('', 404))).rejects.toThrow(/404/);
  });
});
