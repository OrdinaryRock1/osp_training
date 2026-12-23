// @vitest-environment node
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAnswerKey, parseDraft } from '../src/domain/answerKey';
import { parseCatalog } from '../src/domain/catalog';
import { parseTestDefinition } from '../src/domain/testDefinition';

const dir = resolve('docs/examples');

describe('ukázkové soubory (docs/examples)', () => {
  it('jsou platný JSON a obsahují zástupné hodnoty', async () => {
    const files = (await readdir(dir)).filter((f) => f.endsWith('.json'));
    expect(files.length).toBeGreaterThanOrEqual(8);
    for (const file of files) {
      const text = await readFile(resolve(dir, file), 'utf8');
      expect(() => JSON.parse(text), file).not.toThrow();
      expect(text, file).toMatch(/<[^>]+>/);
    }
  });

  it('zástupné hodnoty neprojdou validací (nelze je omylem publikovat jako skutečná data)', async () => {
    const read = async (f: string) => JSON.parse(await readFile(resolve(dir, f), 'utf8'));
    expect(parseCatalog(await read('catalog.example.json')).ok).toBe(false);
    expect(parseTestDefinition(await read('test.example.json')).ok).toBe(false);
    expect(parseAnswerKey(await read('answer-key.example.json')).ok).toBe(false);
    expect(parseDraft(await read('answer-key.draft.example.json')).ok).toBe(false);
  });
});
