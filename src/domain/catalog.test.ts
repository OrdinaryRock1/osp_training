import { definitionPathFor, parseCatalog } from './catalog';

describe('parseCatalog', () => {
  it('přijme prázdný katalog (produkční výchozí stav)', () => {
    const r = parseCatalog({ schemaVersion: 1, tests: [] });
    expect(r.ok && r.data.tests).toEqual([]);
  });

  it('přijme záznam se správnou cestou', () => {
    const r = parseCatalog({
      schemaVersion: 1,
      tests: [{ id: 'abc', definition: definitionPathFor('abc') }],
    });
    expect(r.ok).toBe(true);
  });

  it('odmítne cestu, která neodpovídá id', () => {
    expect(
      parseCatalog({
        schemaVersion: 1,
        tests: [{ id: 'abc', definition: './tests/jine/test.json' }],
      }).ok,
    ).toBe(false);
    expect(
      parseCatalog({
        schemaVersion: 1,
        tests: [{ id: 'abc', definition: '../tests/abc/test.json' }],
      }).ok,
    ).toBe(false);
    expect(
      parseCatalog({
        schemaVersion: 1,
        tests: [{ id: 'abc', definition: 'https://evil/tests/abc/test.json' }],
      }).ok,
    ).toBe(false);
  });

  it('odmítne duplicitní id', () => {
    const entry = { id: 'abc', definition: definitionPathFor('abc') };
    expect(parseCatalog({ schemaVersion: 1, tests: [entry, entry] }).ok).toBe(false);
  });

  it('odmítne neznámou verzi a neznámé klíče', () => {
    expect(parseCatalog({ schemaVersion: 2, tests: [] }).ok).toBe(false);
    expect(parseCatalog({ schemaVersion: 1, tests: [], extra: 1 }).ok).toBe(false);
  });
});
