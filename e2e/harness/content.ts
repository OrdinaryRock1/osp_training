/**
 * SYNTETICKÝ obsah pro E2E testy. Vzniká za běhu v dočasném adresáři (klíč se tak nikdy neukládá
 * do repozitáře) a s ničím skutečným nesouvisí.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { parseAnswerKey } from '../../src/domain/answerKey';
import { parseTestDefinition, type TestDefinition } from '../../src/domain/testDefinition';
import { computeContentVersion } from '../../tools/content/contentVersion';

export const MAIN = 'synthetic-e2e';
export const SECOND = 'synthetic-e2e-b';
export const LIMIT_SECONDS = 600;
/** `2` = novější vydání se změněnou první úlohou a stejným klíčem, `3` totéž s jinou verzí klíče. */
export type Edition = 1 | 2 | 3;

/** Jednobarevný pruhovaný obrázek; `seed` mění vzor. */
function png(seed: number): Buffer {
  const width = 760;
  const height = 320;
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  const rows = Buffer.alloc((width + 1) * height, 0xff);
  for (let y = 0; y < height; y++) {
    rows[y * (width + 1)] = 0;
    if (y % (20 + seed) < 4) rows.fill(0x60, y * (width + 1) + 41, (y + 1) * (width + 1) - 40);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const FOUR = ['A', 'B', 'C', 'D'];
const SECOND_GROUP = ['E', 'F', 'G', 'H'];

interface Built {
  definition: TestDefinition;
  key: unknown;
  images: Array<[string, Buffer]>;
}

function build(id: string, title: string, seed: number, edition: Edition): Built {
  const images: Array<[string, Buffer]> = [];
  const answers: Record<string, unknown> = {};
  const section = (sectionId: string, name: string, order: number, first: number) => ({
    id: sectionId,
    title: name,
    order,
    timeLimitSeconds: LIMIT_SECONDS,
    questions: [0, 1, 2].map((i) => {
      const n = first + i;
      const two = order === 1 && i === 2;
      const image = `questions/q-${n}.png`;
      images.push([image, png(seed + n + (edition > 1 && n === 1 ? 17 : 0))]);
      // Správná odpověď je u všech syntetických úloh stejná; testy ji potřebují znát.
      answers[`q-${n}`] = two ? { g1: 'A', g2: 'E' } : 'A';
      return {
        id: `q-${n}`,
        order: n,
        image,
        options: two ? [...FOUR, ...SECOND_GROUP] : FOUR,
        ...(two && {
          optionGroups: [
            { id: 'g1', options: FOUR },
            { id: 'g2', options: SECOND_GROUP },
          ],
        }),
      };
    }),
  });
  const raw = {
    schemaVersion: 1,
    id,
    contentVersion: 'x',
    title,
    metadata: { source: 'syntetická data E2E', verified: true, date: '2024-05', variant: 'S' },
    sections: [
      section('verbalni', 'Syntetický verbální oddíl', 1, 1),
      section('analyticky', 'Syntetický analytický oddíl', 2, 4),
    ],
    answerKey: { file: 'answer-key.json', status: 'verified' },
    scoring: {
      version: 'synteticke-1',
      unit: 'third',
      correct: 3,
      wrong: -1,
      unanswered: 0,
      multiGroup: { rule: 'all-or-wrong', incomplete: 0, note: 'syntetické pravidlo' },
      source: 'syntetická data E2E',
    },
  };
  const parsed = parseTestDefinition(raw);
  if (!parsed.ok) throw new Error(parsed.errors.join('\n'));
  raw.contentVersion = computeContentVersion(
    parsed.data,
    images.map(([, bytes]) => bytes),
  );
  const key = {
    schemaVersion: 1,
    testId: id,
    testContentVersion: raw.contentVersion,
    keyVersion: edition === 3 ? 'k-2' : 'k-1',
    status: 'verified',
    verifiedAt: '2024-05-01T00:00:00.000Z',
    answers,
  };
  const checked = parseAnswerKey(key);
  if (!checked.ok) throw new Error(checked.errors.join('\n'));
  return { definition: raw as unknown as TestDefinition, key, images };
}

const main = (edition: Edition) => build(MAIN, 'SYNTETICKÝ test E2E', 0, edition);

export const versions = () => ({
  from: main(1).definition.contentVersion,
  to: main(2).definition.contentVersion,
});

/** Zapíše `catalog.json` a oba testy do `<dir>/`. */
export async function writeContent(dir: string, edition: Edition = 1) {
  const tests = [main(edition), build(SECOND, 'SYNTETICKÝ druhý test E2E', 40, 1)];
  for (const { definition, key, images } of tests) {
    const root = join(dir, definition.id);
    await mkdir(join(root, 'questions'), { recursive: true });
    await writeFile(join(root, 'test.json'), JSON.stringify(definition));
    await writeFile(join(root, 'answer-key.json'), JSON.stringify(key));
    for (const [path, bytes] of images) await writeFile(join(root, path), bytes);
  }
  await writeFile(
    join(dir, 'catalog.json'),
    JSON.stringify({
      schemaVersion: 1,
      tests: tests.map(({ definition }) => ({
        id: definition.id,
        definition: `./tests/${definition.id}/test.json`,
      })),
    }),
  );
}
