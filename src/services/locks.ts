/** Zámek „pokus je otevřený v jediné záložce“ nad Web Locks. */
export type LockApi = Pick<LockManager, 'request'>;

/**
 * Požádá o zámek a drží ho do zavolání vrácené funkce. Žádost čeká ve frontě, takže se zámek
 * převezme sám, jakmile ho druhá záložka uvolní (zavřením, odchodem ze stránky nebo pádem).
 */
export function holdLock(
  locks: LockApi,
  name: string,
  onHeld: () => void,
  onError: (error: unknown) => void,
): () => void {
  const abort = new AbortController();
  let release: () => void = () => {};
  const until = new Promise<void>((resolve) => {
    release = resolve;
  });
  let released = false;
  locks
    .request(name, { signal: abort.signal }, async () => {
      if (released) return;
      onHeld();
      await until;
    })
    .catch((error: unknown) => {
      if (!released) onError(error);
    });
  return () => {
    released = true;
    release();
    abort.abort();
  };
}

/** Provede `job`, jen když zámek nikdo nedrží; jinak vrátí `false` a nic neudělá. */
export async function withFreeLock(
  locks: LockApi,
  name: string,
  job: () => Promise<unknown>,
): Promise<boolean> {
  return locks.request(name, { ifAvailable: true }, async (lock) => {
    if (!lock) return false;
    await job();
    return true;
  });
}

export const attemptLockName = (attemptId: string) => `scio-osp-practice:attempt:${attemptId}`;
