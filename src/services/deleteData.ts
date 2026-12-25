import type { Repository } from '../data/db/repository';
import { attemptLockName, withFreeLocks, type LockApi } from './locks';

interface Services {
  repository: Repository;
  locks: LockApi | null;
}

const busy = 'Pokus je otevřený v jiné záložce. Zavřete ji a zkuste to znovu.';

/** Provede mazání, jen když žádný z pokusů není otevřený v jiné záložce. */
async function guarded(locks: LockApi | null, ids: string[], job: () => Promise<void>) {
  if (!(await withFreeLocks(locks, ids.map(attemptLockName), job))) throw new Error(busy);
}

export const deleteAttempt = ({ repository, locks }: Services, id: string) =>
  guarded(locks, [id], () => repository.deleteAttempt(id));

export async function clearHistory({ repository, locks }: Services) {
  const { attempts } = await repository.listAttempts();
  await guarded(
    locks,
    attempts.filter((a) => a.status !== 'in_progress').map((a) => a.id),
    () => repository.clearHistory(),
  );
}

export async function resetAll({ repository, locks }: Services) {
  const { attempts } = await repository.listAttempts();
  await guarded(
    locks,
    attempts.map((a) => a.id),
    () => repository.resetAll(),
  );
  // Pozice v rozpracovaných pokusech už k ničemu nejsou.
  try {
    sessionStorage.clear();
  } catch {
    // bez úložiště není co mazat
  }
}
