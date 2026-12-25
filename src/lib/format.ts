/** Textové zobrazení časového limitu. `null` znamená „není ověřen“, nikoli „bez limitu“. */
export function formatTimeLimit(seconds: number | null): string {
  if (seconds === null) return 'Časový limit není ověřen';
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (rest === 0) return `${minutes} min`;
  return minutes === 0 ? `${rest} s` : `${minutes} min ${rest} s`;
}

/** Zbývající čas jako `mm:ss` (minuty bez převodu na hodiny). */
export function formatClock(seconds: number): string {
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

export function pluralQuestions(count: number): string {
  if (count === 1) return '1 otázka';
  if (count >= 2 && count <= 4) return `${count} otázky`;
  return `${count} otázek`;
}

/** Syntetická vývojová data se označují prefixem `synthetic-` v id. */
export function isSyntheticId(id: string): boolean {
  return id.startsWith('synthetic-');
}

const dateTime = new Intl.DateTimeFormat('cs', { dateStyle: 'medium', timeStyle: 'short' });
export const formatDateTime = (ms: number): string => dateTime.format(ms);

export const pluralAttempts = (count: number): string =>
  `${count} ${count === 1 ? 'pokus' : count >= 2 && count <= 4 ? 'pokusy' : 'pokusů'}`;
