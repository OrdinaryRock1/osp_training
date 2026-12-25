/**
 * Vygeneruje SYNTETICKÁ vývojová data do `dev-fixtures/` (nikoli do `public/`).
 * Hlavní test vzniká skutečnou importní pipeline ze syntetického PDF; ostatní jsou ručně
 * vytvořené chybové scénáře pro ukázku izolace chyb v katalogu.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  stageContentReport,
  stageExtract,
  stageKeyReport,
  stageReconstruct,
  stageRender,
  readJsonFile,
} from '../importer/pipeline';
import { publishContent, publishKey } from '../importer/publish';
import { browserRenderer } from '../importer/render';
import { buildSyntheticPdf, syntheticDemoSections } from '../importer/synthetic/makeSyntheticPdf';
import { workPaths } from '../importer/workdir';
import type { AnswerKeyDraft } from '../../src/domain/answerKey';
import { parseTestDefinition, type TestDefinition } from '../../src/domain/testDefinition';
import { computeContentVersion } from '../content/contentVersion';

const target = resolve('dev-fixtures');
const ID = 'synthetic-importer-demo';

await rm(target, { recursive: true, force: true });
await mkdir(join(target, 'tests'), { recursive: true });
await writeFile(join(target, 'tests', 'catalog.json'), '{"schemaVersion":1,"tests":[]}\n');

const workRoot = await mkdtemp(join(tmpdir(), 'scio-fixtures-'));
try {
  const paths = workPaths(workRoot, ID);
  await mkdir(paths.dir, { recursive: true });
  await writeFile(paths.pdf, buildSyntheticPdf(syntheticDemoSections()));
  await writeFile(
    paths.meta,
    JSON.stringify({
      schemaVersion: 1,
      title: 'SYNTETICKÝ TEST: demo importní pipeline (není oficiální)',
      source: 'syntetická vývojová data vygenerovaná nástrojem tools/dev-fixtures',
      // Syntetická metadata označená jako „ověřená“, aby šlo vyzkoušet stav Připravený.
      verified: true,
      date: '2024-05',
      dateLabel: 'SYNTETICKÝ květen 2024',
      variant: 'S1',
      timeLimits: { 'section-1': 600 },
      scoring: {
        version: 'synteticke-1',
        unit: 'third',
        correct: 3,
        wrong: -1,
        unanswered: 0,
        source: 'syntetická vývojová data',
      },
    }),
  );
  await stageExtract(paths);
  const { document } = await stageReconstruct(paths, ID);
  await stageRender(paths, browserRenderer());
  await stageContentReport(paths);
  await stageKeyReport(paths);

  // „Uživatelská“ potvrzení syntetického testu.
  await writeFile(
    paths.contentConfirmations,
    JSON.stringify({
      schemaVersion: 1,
      testId: ID,
      items: document.questions.map((q) => ({ questionId: q.id, decision: 'confirmed' })),
    }),
  );
  await publishContent({ workRoot, publicDir: target, testId: ID, allowSynthetic: true });

  const draft = (await readJsonFile(paths.draft)) as AnswerKeyDraft;
  await writeFile(
    paths.keyConfirmations,
    JSON.stringify({
      schemaVersion: 1,
      testId: ID,
      items: draft.candidates.map((c) => ({
        questionId: c.questionId,
        decision: 'confirmed',
        answer: c.candidate,
      })),
    }),
  );
  await publishKey({ workRoot, publicDir: target, testId: ID, allowSynthetic: true });

  // Ručně vytvořené scénáře pro katalog.
  const tests = join(target, 'tests');
  const write = async (id: string, file: string, content: string) => {
    await mkdir(join(tests, id), { recursive: true });
    await writeFile(join(tests, id, file), content);
  };
  const base = (id: string) => ({
    schemaVersion: 1,
    id,
    contentVersion: computeContentVersion({ sections: [] } as unknown as TestDefinition, []),
    title: `SYNTETICKÝ TEST: ${id} (není oficiální)`,
    metadata: { source: 'syntetická vývojová data', verified: false },
    sections: [] as unknown[],
  });
  const question = (id: string, image: string) => ({
    id,
    order: 1,
    image,
    options: ['A', 'B', 'C'],
  });

  await write('synthetic-upcoming', 'test.json', JSON.stringify(base('synthetic-upcoming')));
  // Test s otázkami, ale NEOVĚŘENÝMI metadaty: v katalogu „Připravuje se“, bez možnosti spuštění.
  const png = await readFile(join(tests, ID, 'questions', 'section-1-q1.png'));
  const unverified = parseTestDefinition({
    ...base('synthetic-unverified'),
    sections: [
      {
        id: 'unverified-section',
        title: 'Oddíl testu s neověřenými metadaty',
        order: 1,
        timeLimitSeconds: null,
        questions: [{ ...question('unverified-q1', 'questions/unverified-q1.png'), topicId: null }],
      },
    ],
  });
  if (!unverified.ok) throw new Error(unverified.errors.join('; '));
  await write(
    'synthetic-unverified',
    'test.json',
    JSON.stringify({
      ...unverified.data,
      contentVersion: computeContentVersion(unverified.data, [png]),
    }),
  );
  await mkdir(join(tests, 'synthetic-unverified', 'questions'), { recursive: true });
  await writeFile(join(tests, 'synthetic-unverified', 'questions', 'unverified-q1.png'), png);
  await write('synthetic-broken-json', 'test.json', '{ tohle není platný JSON');
  await write(
    'synthetic-bad-version',
    'test.json',
    JSON.stringify({ ...base('synthetic-bad-version'), schemaVersion: 99 }),
  );
  await write(
    'synthetic-missing-images',
    'test.json',
    JSON.stringify({
      ...base('synthetic-missing-images'),
      metadata: { source: 'syntetická vývojová data', verified: true, variant: 'S2' },
      sections: [
        {
          id: 'missing-section',
          title: 'Oddíl s chybějícími obrázky',
          order: 1,
          questions: [question('missing-q1', 'questions/neexistuje.png')],
        },
      ],
    }),
  );
  await write(
    'synthetic-bad-path',
    'test.json',
    JSON.stringify({
      ...base('synthetic-bad-path'),
      sections: [
        {
          id: 'bad-section',
          title: 'Únik z adresáře',
          order: 1,
          questions: [question('bad-q1', '../synthetic-importer-demo/questions/section-1-q1.png')],
        },
      ],
    }),
  );
  // Doplnit do katalogu.
  const catalogPath = join(tests, 'catalog.json');
  const catalog = (await readJsonFile(catalogPath)) as {
    tests: Array<{ id: string; definition: string }>;
  };
  for (const id of [
    'synthetic-upcoming',
    'synthetic-unverified',
    'synthetic-broken-json',
    'synthetic-bad-version',
    'synthetic-missing-images',
    'synthetic-bad-path',
  ]) {
    catalog.tests.push({ id, definition: `./tests/${id}/test.json` });
  }
  await writeFile(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`);
  console.log(`Syntetická vývojová data vygenerována do ${target}`);
} finally {
  await rm(workRoot, { recursive: true, force: true });
}
