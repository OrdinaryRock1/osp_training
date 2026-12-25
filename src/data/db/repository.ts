import { z } from 'zod';
import {
  abandonAttempt,
  closeSection,
  parseAttempt,
  responseProblem,
  responseSchema,
  settleExpired,
  startNextSection,
  type Attempt,
  type QuestionResponse,
} from '../../domain/attempt';
import {
  attemptResultSchema,
  isSubmitted,
  parseAttemptResult,
  type AttemptResult,
} from '../../domain/evaluation';
import { formatIssues, parseVersioned } from '../../domain/parse';
import { THEME_PREFERENCES, type ThemePreference } from '../../lib/theme';
import {
  asPromise,
  openDatabase,
  runTransaction,
  StorageError,
  type OpenOptions,
} from './database';

export const SETTINGS_SCHEMA_VERSION = 1;
export const settingsSchema = z.strictObject({
  key: z.literal('app'),
  schemaVersion: z.literal(SETTINGS_SCHEMA_VERSION),
  theme: z.enum(THEME_PREFERENCES as [ThemePreference, ...ThemePreference[]]),
  updatedAt: z.number().int().nonnegative(),
});
export type AppSettings = z.output<typeof settingsSchema>;

/** Odpověď odmítly doménové kontroly (oddíl je ukončený nebo vypršel čas); opakování nepomůže. */
export class ResponseRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ResponseRejectedError';
  }
}

export interface LoadedAttempt {
  attempt: Attempt;
  responses: Map<string, QuestionResponse>;
}
export interface AttemptList {
  attempts: Attempt[];
  /** Záznamy, které neprošly validací: nemažou se, jen se oznámí. */
  invalid: number;
}

export interface Repository {
  /** Založí pokus; běží-li už stejný (test, režim, oddíly), vrátí ten běžící. */
  createAttempt(attempt: Attempt): Promise<Attempt>;
  loadAttempt(id: string): Promise<LoadedAttempt | null>;
  listAttempts(): Promise<AttemptList>;
  /** Uzavře oddíl po termínu; jinak nic nezapisuje. */
  settleExpired(id: string, now: number): Promise<Attempt>;
  startNextSection(id: string, now: number): Promise<Attempt>;
  saveResponse(response: QuestionResponse): Promise<void>;
  /** V jedné transakci uloží dosud neuložené odpovědi a oddíl ukončí. */
  closeSection(
    id: string,
    sectionId: string,
    now: number,
    unsaved: readonly QuestionResponse[],
  ): Promise<Attempt>;
  abandonAttempt(id: string, now: number): Promise<Attempt>;
  loadResult(attemptId: string): Promise<AttemptResult | null>;
  /**
   * Uloží výsledek odevzdaného pokusu. Existuje-li už výsledek se stejnou verzí klíče i bodování,
   * nechá ho být a vrátí ho; pokus ani odpovědi nikdy nemění.
   */
  saveResult(result: AttemptResult): Promise<AttemptResult>;
  loadSettings(): Promise<AppSettings | null>;
  saveSettings(settings: AppSettings): Promise<void>;
}

const corrupt = (what: string, errors: string[]) =>
  new StorageError('corrupt', `${what} je poškozený nebo z jiné verze: ${errors.join(' ')}`);

function readAttempt(raw: unknown): Attempt {
  const parsed = parseAttempt(raw);
  if (!parsed.ok) throw corrupt('Uložený pokus', parsed.errors);
  return parsed.data;
}

const scopeOf = (a: Attempt) =>
  JSON.stringify([a.testId, a.testContentVersion, a.mode, a.sections.map((s) => s.sectionId)]);

export function createRepository(options: Omit<OpenOptions, 'onClosed'> = {}): Repository {
  let connection: Promise<IDBDatabase> | null = null;
  /** Spojení se otevře při prvním použití; po chybě nebo zavření se příště zkusí znovu. */
  const open = () => {
    connection ??= openDatabase({ ...options, onClosed: () => (connection = null) }).catch(
      (error: unknown) => {
        connection = null;
        throw error;
      },
    );
    return connection;
  };
  const run = async <T>(
    stores: string[],
    mode: IDBTransactionMode,
    body: (tx: IDBTransaction) => Promise<T>,
  ) => runTransaction(await open(), stores, mode, body);

  const getAttempt = async (tx: IDBTransaction, id: string) => {
    const raw: unknown = await asPromise(tx.objectStore('attempts').get(id));
    if (raw === undefined) throw new StorageError('read-failed', 'Pokus v úložišti není.');
    return readAttempt(raw);
  };
  /** Přechod stavu: čtení, čistá funkce a zápis v jedné transakci. Beze změny se nezapisuje. */
  const transition = (id: string, change: (a: Attempt) => Attempt) =>
    run(['attempts'], 'readwrite', async (tx) => {
      const before = await getAttempt(tx, id);
      const after = change(before);
      if (after !== before) await asPromise(tx.objectStore('attempts').put(after));
      return after;
    });

  return {
    createAttempt: (attempt) =>
      run(['attempts'], 'readwrite', async (tx) => {
        const store = tx.objectStore('attempts');
        const rows: unknown[] = await asPromise(store.index('testId').getAll(attempt.testId));
        for (const raw of rows) {
          const parsed = parseAttempt(raw);
          if (!parsed.ok || parsed.data.status !== 'in_progress') continue;
          const other = settleExpired(parsed.data, attempt.startedAt);
          if (other !== parsed.data) await asPromise(store.put(other));
          if (other.status === 'in_progress' && scopeOf(other) === scopeOf(attempt)) return other;
        }
        await asPromise(store.add(readAttempt(attempt)));
        return attempt;
      }),

    loadAttempt: (id) =>
      run(['attempts', 'responses'], 'readonly', async (tx) => {
        const raw: unknown = await asPromise(tx.objectStore('attempts').get(id));
        if (raw === undefined) return null;
        const attempt = readAttempt(raw);
        const rows: unknown[] = await asPromise(
          tx.objectStore('responses').index('attemptId').getAll(id),
        );
        const responses = new Map<string, QuestionResponse>();
        for (const row of rows) {
          const parsed = responseSchema.safeParse(row);
          if (!parsed.success) throw corrupt('Uložená odpověď', formatIssues(parsed.error));
          responses.set(parsed.data.questionId, parsed.data);
        }
        return { attempt, responses };
      }),

    listAttempts: () =>
      run(['attempts'], 'readonly', async (tx) => {
        const rows: unknown[] = await asPromise(tx.objectStore('attempts').getAll());
        const attempts: Attempt[] = [];
        let invalid = 0;
        for (const row of rows) {
          const parsed = parseAttempt(row);
          if (parsed.ok) attempts.push(parsed.data);
          else invalid++;
        }
        attempts.sort((a, b) => b.startedAt - a.startedAt);
        return { attempts, invalid };
      }),

    settleExpired: (id, now) => transition(id, (a) => settleExpired(a, now)),
    startNextSection: (id, now) => transition(id, (a) => startNextSection(a, now)),
    abandonAttempt: (id, now) => transition(id, (a) => abandonAttempt(a, now)),

    loadResult: (attemptId) =>
      run(['results'], 'readonly', async (tx) => {
        const raw: unknown = await asPromise(tx.objectStore('results').get(attemptId));
        if (raw === undefined) return null;
        const parsed = parseAttemptResult(raw);
        if (!parsed.ok) throw corrupt('Uložený výsledek', parsed.errors);
        return parsed.data;
      }),

    saveResult: (result) =>
      run(['attempts', 'results'], 'readwrite', async (tx) => {
        const attempt = await getAttempt(tx, result.attemptId);
        if (!isSubmitted(attempt) || attempt.testContentVersion !== result.testContentVersion)
          throw new StorageError('write-failed', 'Výsledek nepatří k odevzdanému pokusu.');
        const store = tx.objectStore('results');
        const old = parseAttemptResult(await asPromise(store.get(result.attemptId)));
        if (
          old.ok &&
          old.data.keyVersion === result.keyVersion &&
          old.data.scoringVersion === result.scoringVersion
        )
          return old.data;
        await asPromise(store.put(attemptResultSchema.parse(result)));
        return result;
      }),

    async saveResponse(response) {
      let rejected: string | null = null;
      await run(['attempts', 'responses'], 'readwrite', async (tx) => {
        rejected = responseProblem(await getAttempt(tx, response.attemptId), response);
        if (rejected === null)
          await asPromise(tx.objectStore('responses').put(responseSchema.parse(response)));
      });
      if (rejected !== null) throw new ResponseRejectedError(rejected);
    },

    closeSection: (id, sectionId, now, unsaved) =>
      run(['attempts', 'responses'], 'readwrite', async (tx) => {
        const before = await getAttempt(tx, id);
        const after = closeSection(before, sectionId, now);
        if (after === before) return before;
        for (const r of unsaved)
          if (responseProblem(before, r) === null)
            await asPromise(tx.objectStore('responses').put(responseSchema.parse(r)));
        await asPromise(tx.objectStore('attempts').put(after));
        return after;
      }),

    loadSettings: () =>
      run(['settings'], 'readonly', async (tx) => {
        const raw: unknown = await asPromise(tx.objectStore('settings').get('app'));
        if (raw === undefined) return null;
        const parsed = parseVersioned(settingsSchema, raw, SETTINGS_SCHEMA_VERSION, 'Nastavení');
        if (!parsed.ok) throw corrupt('Záznam nastavení', parsed.errors);
        return parsed.data;
      }),

    saveSettings: async (settings) => {
      await run(['settings'], 'readwrite', (tx) =>
        asPromise(tx.objectStore('settings').put(settingsSchema.parse(settings))),
      );
    },
  };
}
