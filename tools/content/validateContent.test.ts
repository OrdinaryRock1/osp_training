// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { PNG_BYTES, TempContent } from './fsFixture';
import { validateContent } from './validateContent';

let content: TempContent;
beforeEach(async () => {
  content = await TempContent.create();
});
afterEach(async () => {
  await content.remove();
});

const opts = { allowSynthetic: true };
const errorsOf = async (o = opts) =>
  (await validateContent(content.dir, o)).issues.filter((i) => i.level === 'error');
const messages = async (o = opts) =>
  (await errorsOf(o)).map((i) => `${i.path}: ${i.message}`).join('\n');

describe('validateContent', () => {
  it('prázdný katalog je platný', async () => {
    await content.writeCatalog([]);
    const r = await validateContent(content.dir);
    expect(r.ok).toBe(true);
    expect(r.testsChecked).toBe(0);
  });

  it('chybějící katalog je chyba', async () => {
    const r = await validateContent(content.dir);
    expect(r.ok).toBe(false);
  });

  it('platný test bez klíče projde', async () => {
    await content.addTest('synthetic-a');
    await content.writeCatalog(['synthetic-a']);
    expect(await errorsOf()).toEqual([]);
  });

  it('platný test s ověřeným klíčem projde', async () => {
    await content.addTest('synthetic-a', {
      test: { answerKey: { file: 'answer-key.json', status: 'verified' } },
      key: {},
    });
    await content.writeCatalog(['synthetic-a']);
    expect(await errorsOf()).toEqual([]);
  });

  it('syntetická data v produkci (bez allowSynthetic) jsou chyba', async () => {
    await content.addTest('synthetic-a');
    await content.writeCatalog(['synthetic-a']);
    expect(await messages({ allowSynthetic: false })).toMatch(/Syntetick/);
  });

  describe('zakázané soubory (únik zdroje nebo klíče)', () => {
    beforeEach(async () => {
      await content.addTest('synthetic-a');
      await content.writeCatalog(['synthetic-a']);
    });
    it.each([
      'source.pdf',
      'tests/synthetic-a/source.pdf',
      'tests/synthetic-a/answer-key.draft.json',
      'tests/synthetic-a/key-confirmations.json',
      'tests/synthetic-a/content-confirmations.json',
      'tests/synthetic-a/review/report.html',
      'work/x.json',
    ])('odmítne %s', async (file) => {
      await content.write(file, 'x');
      const m = await messages();
      expect(m).toContain(file);
    });

    it('odmítne cizí soubor v adresáři testu a v tests/', async () => {
      await content.write('tests/synthetic-a/notes.txt', 'x');
      await content.write('tests/readme.txt', 'x');
      const m = await messages();
      expect(m).toMatch(/notes\.txt/);
      expect(m).toMatch(/readme\.txt/);
    });

    it('odmítne obrázek mimo questions/ a s jinou příponou', async () => {
      await content.write('tests/synthetic-a/solution.png', PNG_BYTES);
      await content.write('tests/synthetic-a/questions/x.gif', PNG_BYTES);
      const m = await messages();
      expect(m).toMatch(/solution\.png/);
      expect(m).toMatch(/x\.gif/);
    });

    it('odmítne adresář testu, který není v katalogu', async () => {
      await content.addTest('synthetic-orphan');
      expect(await messages()).toMatch(/synthetic-orphan.*není v katalogu/);
    });
  });

  it('chybějící obrázek a soubor, který není obrázek', async () => {
    const t = await content.addTest('synthetic-a', { images: false });
    await content.write(`tests/synthetic-a/${t.sections[0]!.questions[0]!.image}`, 'není obrázek');
    await content.writeCatalog(['synthetic-a']);
    const m = await messages();
    expect(m).toMatch(/Chybí obrázek otázky sq-2/);
    expect(m).toMatch(/není platný PNG ani WebP/);
  });

  it('test.json s vloženým klíčem neprojde (přísné schéma)', async () => {
    await content.addTest('synthetic-a');
    await content.writeCatalog(['synthetic-a']);
    const test = JSON.parse(
      await (
        await import('node:fs/promises')
      ).readFile(`${content.dir}/tests/synthetic-a/test.json`, 'utf8'),
    );
    test.sections[0].questions[0].correctAnswer = 'A';
    await content.writeJson('tests/synthetic-a/test.json', test);
    expect(await messages()).toMatch(/correctAnswer|Unrecognized key/);
  });

  it('neplatný JSON a neznámá verze schématu', async () => {
    await content.write('tests/synthetic-a/test.json', '{ rozbité');
    await content.writeCatalog(['synthetic-a']);
    expect(await messages()).toMatch(/Nelze načíst/);
    await content.writeJson('tests/synthetic-a/test.json', { schemaVersion: 9 });
    expect(await messages()).toMatch(/verze schématu/);
  });

  describe('konzistence klíče', () => {
    it('klíč na disku bez odkazu v test.json', async () => {
      await content.addTest('synthetic-a', { key: {} });
      await content.writeCatalog(['synthetic-a']);
      expect(await messages()).toMatch(/test\.json na něj neodkazuje/);
    });
    it('odkaz bez souboru klíče', async () => {
      await content.addTest('synthetic-a', {
        test: { answerKey: { file: 'answer-key.json', status: 'unverified' } },
      });
      await content.writeCatalog(['synthetic-a']);
      expect(await messages()).toMatch(/soubor chybí/);
    });
    it('rozpor ve stavu klíče mezi test.json a souborem', async () => {
      await content.addTest('synthetic-a', {
        test: { answerKey: { file: 'answer-key.json', status: 'unverified' } },
        key: {}, // verified
      });
      await content.writeCatalog(['synthetic-a']);
      expect(await messages()).toMatch(/liší od stavu v test\.json/);
    });
    it('ověřený klíč s jinou verzí obsahu nebo neúplným pokrytím', async () => {
      await content.addTest('synthetic-a', {
        test: { answerKey: { file: 'answer-key.json', status: 'verified' } },
        key: { testContentVersion: 'stará', answers: { 'sq-1': 'A' } },
      });
      await content.writeCatalog(['synthetic-a']);
      const m = await messages();
      expect(m).toMatch(/jiné verzi obsahu/);
      expect(m).toMatch(/nepokrývá/);
    });
    it('neověřený klíč je jen varování, ne chyba', async () => {
      await content.addTest('synthetic-a', {
        test: { answerKey: { file: 'answer-key.json', status: 'unverified' } },
        key: { status: 'unverified', verifiedAt: null },
      });
      await content.writeCatalog(['synthetic-a']);
      const r = await validateContent(content.dir, opts);
      expect(r.ok).toBe(true);
      expect(r.issues.some((i) => i.level === 'warning')).toBe(true);
    });
  });

  describe('contentVersion se vynucuje', () => {
    const readTest = async () =>
      JSON.parse(await readFile(`${content.dir}/tests/synthetic-a/test.json`, 'utf8'));

    beforeEach(async () => {
      await content.addTest('synthetic-a', {
        test: { answerKey: { file: 'answer-key.json', status: 'verified' } },
        key: {},
      });
      await content.writeCatalog(['synthetic-a']);
    });

    it('správně spočítaná verze projde (včetně ověřeného klíče)', async () => {
      expect(await errorsOf()).toEqual([]);
    });

    it('přeházení pořadí otázek bez nové verze → chyba (klíč nesmí zdědit platnost)', async () => {
      const test = await readTest();
      test.sections[0].questions[0].order = 2;
      test.sections[0].questions[1].order = 1;
      await content.writeJson('tests/synthetic-a/test.json', test);
      expect(await messages()).toMatch(/contentVersion .* neodpovídá obsahu testu/);
    });

    it('změna možností, obrázku nebo odebrání otázky → chyba', async () => {
      const test = await readTest();
      test.sections[0].questions[0].options = ['A', 'B'];
      await content.writeJson('tests/synthetic-a/test.json', test);
      expect(await messages()).toMatch(/neodpovídá obsahu testu/);
    });

    it('změna bajtů obrázku → chyba', async () => {
      await content.write(
        'tests/synthetic-a/questions/sq-1.png',
        Buffer.concat([PNG_BYTES, Buffer.from([1])]),
      );
      expect(await messages()).toMatch(/neodpovídá obsahu testu/);
    });

    it('změna názvu, metadat nebo ověřeného limitu verzi NEMĚNÍ', async () => {
      const test = await readTest();
      test.title = 'Jiný název';
      test.metadata.verified = true;
      test.metadata.variant = 'B';
      test.sections[0].timeLimitSeconds = 1200;
      test.sections[0].questions[0].topicId = 'tema';
      await content.writeJson('tests/synthetic-a/test.json', test);
      expect(await errorsOf()).toEqual([]);
    });

    it('ručně upravená verze → chyba s očekávanou hodnotou', async () => {
      const test = await readTest();
      test.contentVersion = 'moje-verze';
      await content.writeJson('tests/synthetic-a/test.json', test);
      expect(await messages()).toMatch(/očekáváno „[0-9a-f]{16}“/);
    });
  });

  it('vysvětlení: neznámá otázka a jiná verze obsahu', async () => {
    await content.addTest('synthetic-a', { test: { explanations: { file: 'explanations.json' } } });
    await content.writeJson('tests/synthetic-a/explanations.json', {
      schemaVersion: 1,
      testId: 'synthetic-a',
      testContentVersion: 'jina',
      items: { 'sq-99': { text: 'text' } },
    });
    await content.writeCatalog(['synthetic-a']);
    const m = await messages();
    expect(m).toMatch(/jiné verzi obsahu/);
    expect(m).toMatch(/neznámou otázku sq-99/);
  });
});
