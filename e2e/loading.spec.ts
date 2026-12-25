import { completeFullTest, expect, next, start, test } from './harness/app';
import { DIST } from './harness/build';
import { serve } from '../tools/server/staticServer';

test('grafy se stahují jen na přehledu, další obrázek předem, nic mimo server', async ({
  page,
  app,
}) => {
  const outside: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).hostname !== 'localhost') outside.push(r.url());
  });
  const chart = () => app.requests.some((p) => /TrendChart/.test(p));
  await start(page, app);
  await expect.poll(() => app.requests.some((p) => p.endsWith('/q-2.png'))).toBe(true);
  expect(app.requests.some((p) => p.endsWith('/q-3.png'))).toBe(false);
  await next(page).click();
  await expect.poll(() => app.requests.some((p) => p.endsWith('/q-3.png'))).toBe(true);
  await page.goto(app.url('katalog'));
  await page.goto(app.url(''));
  await expect(page.getByText('Trend vzniká z odevzdaných celých testů.')).toBeVisible();
  expect(chart()).toBe(false);
  expect(outside).toEqual([]);
});

test('po dokončeném testu má přehled grafy i jejich text', async ({ page, app }) => {
  await completeFullTest(page, app);
  expect(app.requests.some((p) => /TrendChart/.test(p))).toBe(false);
  await page.goto(app.url(''));
  await expect(page.locator('.recharts-surface')).toHaveCount(2);
  expect(app.requests.some((p) => /TrendChart/.test(p))).toBe(true);
  const text = page.getByRole('list', { name: /Vývoj výsledků v textu/ });
  await expect(text).toContainText('1,67 b.');
  await expect(text).toContainText('%');
});

test('nasazení v podadresáři funguje', async ({ page, app }) => {
  const port = 41000 + test.info().workerIndex;
  const server = await serve(port, {
    root: DIST,
    mounts: { '/osp/sub/tests/': app.contentDir, '/osp/sub/': DIST },
  });
  try {
    await page.goto(`http://localhost:${port}/osp/sub/index.html#/katalog/synthetic-e2e`);
    await page.getByRole('button', { name: 'Spustit celý test' }).click();
    await page.getByRole('button', { name: 'Spustit čas' }).click();
    await expect(page.getByRole('img', { name: /^Zadání úlohy 1,/ })).toBeVisible();
    await expect
      .poll(() => page.locator('main img').evaluate((i: HTMLImageElement) => i.naturalWidth))
      .toBeGreaterThan(0);
  } finally {
    await server.close();
  }
});
