/** Jednou před testy: produkční sestavení bez `public/` (skutečný obsah se testů nedotkne). */
import { copyFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'vite';
import { MAIN, versions } from './content';

export const DIST = resolve('e2e/.dist');

export default async function globalSetup() {
  const { from, to } = versions();
  const marker = 'export const CONTENT_REVISIONS: readonly ContentRevision[] = [';
  await build({
    logLevel: 'warn',
    publicDir: false,
    build: { outDir: DIST, emptyOutDir: true },
    plugins: [
      {
        // Záznam o vydání pro syntetický test; aplikace má v kódu jen ty skutečné.
        name: 'e2e-content-revision',
        enforce: 'pre',
        transform(code, id) {
          if (!id.endsWith('contentRevisions.ts')) return null;
          if (!code.includes(marker)) throw new Error('Záznam o vydáních se nenašel.');
          return code.replace(
            marker,
            `${marker}{ testId: '${MAIN}', from: '${from}', to: '${to}', changed: ['q-1'] },`,
          );
        },
      },
    ],
  });
  await copyFile(resolve('public/favicon.svg'), resolve(DIST, 'favicon.svg'));
}
