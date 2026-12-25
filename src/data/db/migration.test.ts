import { IDBFactory } from 'fake-indexeddb';
import phase4 from './fixtures/phase4-database.json';
import { asPromise, MIGRATIONS, openDatabase } from './database';
import { createRepository } from './repository';

/**
 * `fixtures/phase4-database.json` jsou doslovné záznamy, které zapsala aplikace z Fáze 4
 * (odevzdaný, pozastavený a běžící pokus, odpovědi, výsledek a nastavení). Odpovědi jsou náhodné.
 */
const STORES = ['attempts', 'responses', 'results', 'settings'] as const;
const NAME = 'scio-osp-practice';

async function phase4Database(factory: IDBFactory) {
  const db = await openDatabase({ factory, migrations: MIGRATIONS.slice(0, 2) });
  const tx = db.transaction([...STORES], 'readwrite');
  for (const store of STORES)
    for (const row of phase4.stores[store]) tx.objectStore(store).put(row);
  await new Promise((resolve) => (tx.oncomplete = resolve));
  db.close();
}

async function dump(factory: IDBFactory) {
  const db = await new Promise<IDBDatabase>((resolve) => {
    const open = factory.open(NAME);
    open.onsuccess = () => resolve(open.result);
  });
  const rows: Record<string, unknown[]> = {};
  for (const store of STORES)
    rows[store] = await asPromise(db.transaction(store).objectStore(store).getAll());
  const version = db.version;
  db.close();
  return { version, rows };
}

it('obsahuje dokončený, rozpracovaný i pozastavený pokus', () => {
  const states = phase4.stores.attempts.map(
    (a) => `${a.status}:${a.sections.map((s) => s.status).join()}`,
  );
  expect(states.sort()).toEqual([
    'in_progress:active,pending',
    'in_progress:closed,pending',
    'submitted:closed,closed',
  ]);
});

it('migrace na verzi 3 nezmění ani jeden záznam a pokusy jdou dál používat', async () => {
  const factory = new IDBFactory();
  await phase4Database(factory);
  const before = await dump(factory);
  expect(before.version).toBe(2);

  const repository = createRepository({ factory });
  const list = await repository.listAttempts();
  expect(list).toMatchObject({ invalid: 0 });
  expect(list.attempts).toHaveLength(3);
  const after = await dump(factory);
  expect(after.version).toBe(3);
  expect(after.rows).toEqual(before.rows);

  for (const attempt of list.attempts) {
    const loaded = await repository.loadAttempt(attempt.id);
    expect(loaded?.timings.size).toBe(0);
    expect(loaded?.attempt.measured).toBeUndefined();
  }
  expect((await repository.loadSettings())?.theme).toBe('dark');

  // Pozastavený pokus jde po migraci spustit a odpovědět v něm.
  const paused = list.attempts.find((a) => a.sections[0]!.status === 'closed' && !a.finishedAt)!;
  const resumed = await repository.startNextSection(paused.id, 2_000_000_000_000);
  const section = resumed.sections[1]!;
  await repository.saveResponse({
    attemptId: paused.id,
    sectionId: section.sectionId,
    questionId: section.questions[0]!.questionId,
    answers: { g1: 'A' },
    markedForReview: false,
    updatedAt: 2_000_000_000_001,
  });
  // U staršího pokusu se čas neměří ani dodatečně.
  await repository.addTimings(paused.id, new Map([[section.questions[0]!.questionId, 500]]));
  expect((await repository.loadAttempt(paused.id))?.timings.size).toBe(0);

  // Záloha obsahuje všechno z Fáze 4.
  const data = await repository.exportData();
  expect(data.invalid).toBe(0);
  expect(data.responses).toHaveLength(phase4.stores.responses.length + 1);
  expect(data.settings).toEqual(phase4.stores.settings[0]);
});

it('selhaná migrace nechá databázi ve verzi 2 se všemi daty', async () => {
  const factory = new IDBFactory();
  await phase4Database(factory);
  const before = await dump(factory);
  const broken = [
    ...MIGRATIONS.slice(0, 2),
    (db: IDBDatabase) => {
      db.createObjectStore('timings');
      throw new Error('záměrná chyba');
    },
  ];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await expect(openDatabase({ factory, migrations: broken })).rejects.toThrow(/nelze otevřít/);
  expect(await dump(factory)).toEqual(before);
  vi.restoreAllMocks();
});
