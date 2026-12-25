import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { makeSyntheticKey, makeSyntheticTest } from '../../src/test/fixtures';
import { flattenQuestions } from '../../src/domain/testDefinition';
import { computeContentVersion } from './contentVersion';
import type { AnswerKey } from '../../src/domain/answerKey';
import type { TestDefinition } from '../../src/domain/testDefinition';

/** Platná PNG hlavička (stačí pro kontrolu typu souboru; nejde o skutečný obraz). */
export const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0,
]);

export class TempContent {
  constructor(readonly dir: string) {}

  static async create(): Promise<TempContent> {
    return new TempContent(await mkdtemp(join(tmpdir(), 'scio-content-')));
  }

  async write(relPath: string, data: string | Buffer): Promise<void> {
    const full = join(this.dir, ...relPath.split('/'));
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, data);
  }

  async writeJson(relPath: string, value: unknown): Promise<void> {
    await this.write(relPath, JSON.stringify(value, null, 2));
  }

  async remove(): Promise<void> {
    await rm(this.dir, { recursive: true, force: true });
  }

  /**
   * Zapíše platný syntetický test včetně obrázků se SPRÁVNĚ spočítanou `contentVersion`.
   * `key` jsou přepisy klíče; klíč je ve výchozím stavu vázán na spočítanou verzi.
   */
  async addTest(
    id: string,
    options: {
      test?: Partial<TestDefinition>;
      key?: Partial<AnswerKey> | null;
      images?: boolean;
      /** Přepíše spočítanou verzi (pro testy nesouladu). */
      contentVersion?: string;
    } = {},
  ): Promise<TestDefinition> {
    const base = makeSyntheticTest({ id, ...options.test });
    const version = computeContentVersion(
      base,
      flattenQuestions(base).map(() => PNG_BYTES),
    );
    const test = { ...base, contentVersion: options.contentVersion ?? version };
    await this.writeJson(`tests/${id}/test.json`, stripNulls(test));
    if (options.images !== false) {
      for (const section of test.sections) {
        for (const question of section.questions) {
          await this.write(`tests/${id}/${question.image}`, PNG_BYTES);
        }
      }
    }
    if (options.key) {
      await this.writeJson(
        `tests/${id}/answer-key.json`,
        makeSyntheticKey({ testId: id, testContentVersion: version, ...options.key }),
      );
    }
    return test;
  }

  async writeCatalog(ids: string[]): Promise<void> {
    await this.writeJson('tests/catalog.json', {
      schemaVersion: 1,
      tests: ids.map((id) => ({ id, definition: `./tests/${id}/test.json` })),
    });
  }
}

function stripNulls(test: TestDefinition) {
  const { answerKey, explanations, scoring, ...rest } = test;
  return {
    ...rest,
    ...(answerKey ? { answerKey } : {}),
    ...(explanations ? { explanations } : {}),
    ...(scoring ? { scoring } : {}),
  };
}

export { makeSyntheticKey };
