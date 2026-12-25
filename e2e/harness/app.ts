/** Společné fixtury: vlastní server a obsah pro každý test, nový profil prohlížeče od Playwrightu. */
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test as base, type Page } from '@playwright/test';
import { serve } from '../../tools/server/staticServer';
import { DIST } from './build';
import { LIMIT_SECONDS, MAIN, writeContent, type Edition } from './content';

export { expect, LIMIT_SECONDS, MAIN };

export interface App {
  url: (hash?: string) => string;
  /** Cesty všech požadavků na server. */
  requests: string[];
  keyRequests: () => string[];
  publish: (edition: Edition) => Promise<void>;
  contentDir: string;
}

const freePort = () =>
  new Promise<number>((done) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => done(port));
    });
  });

export const test = base.extend<{ app: App }>({
  app: async ({}, use) => {
    const contentDir = await mkdtemp(join(tmpdir(), 'osp-e2e-'));
    await writeContent(contentDir);
    const requests: string[] = [];
    const port = await freePort();
    if (port === 5173) throw new Error('Port 5173 patří uživateli.');
    const server = await serve(port, {
      root: DIST,
      mounts: { '/tests/': contentDir },
      onRequest: (path) => requests.push(path),
    });
    await use({
      url: (hash = '') => `http://localhost:${port}/#/${hash}`,
      requests,
      keyRequests: () => requests.filter((p) => p.includes('answer-key')),
      publish: (edition) => writeContent(contentDir, edition),
      contentDir,
    });
    await server.close();
    await rm(contentDir, { recursive: true, force: true });
  },
});

export const heading = (page: Page, number: number) =>
  page.getByRole('heading', { name: `Úloha ${number}`, exact: true });

export const option = (page: Page, label: string) =>
  page.getByRole('button', { name: `Možnost ${label}`, exact: true });

export const next = (page: Page) => page.getByRole('button', { name: 'Další →' });

export const saved = (page: Page) => expect(page.locator('[data-save="saved"]')).toBeVisible();

/** Spustí pokus z detailu testu a potvrdí dialog. */
export async function start(page: Page, app: App, name = 'Spustit celý test', testId = MAIN) {
  await page.goto(app.url(`katalog/${testId}`));
  await page.getByRole('button', { name, exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Spustit čas|Začít/ })
    .click();
  await expect(page).toHaveURL(/pokus\//);
}

/** Potvrdí ukončení oddílu nebo odevzdání. */
export async function finish(page: Page, button: 'Ukončit oddíl' | 'Odevzdat') {
  await page.getByRole('button', { name: button, exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: button, exact: true }).click();
}

/** Celý test: v 1. oddíle správně, špatně a neúplně; ve 2. oddíle jedna správně. */
export async function completeFullTest(page: Page, app: App) {
  await start(page, app);
  await option(page, 'A').click();
  await next(page).click();
  await option(page, 'B').click();
  await next(page).click();
  await option(page, 'A').click();
  await saved(page);
  await finish(page, 'Ukončit oddíl');
  await page.getByRole('button', { name: /^Spustit: / }).click();
  await option(page, 'A').click();
  await saved(page);
  await finish(page, 'Odevzdat');
  await expect(page.locator('[data-score]')).toBeVisible();
}
