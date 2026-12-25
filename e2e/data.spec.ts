import { readFile } from 'node:fs/promises';
import {
  completeFullTest,
  expect,
  finish,
  heading,
  option,
  saved,
  start,
  test,
} from './harness/app';

test('chybné otázky a náhodný výběr', async ({ page, app }) => {
  await completeFullTest(page, app);
  await page.goto(app.url('procvicovani'));
  await expect(page.getByText('K dispozici 1 otázka.')).toBeVisible();
  await page.getByLabel('Přidat i nezodpovězené').check();
  await expect(page.getByText('K dispozici 4 otázky.')).toBeVisible();
  await page.getByLabel('Přidat i nezodpovězené').uncheck();
  await page.getByRole('button', { name: 'Procvičit chyby' }).click();
  await expect(page.getByText('SYNTETICKÝ test E2E · úloha 2')).toBeVisible();
  await expect(
    page.getByRole('img', { name: 'Zadání úlohy 2, SYNTETICKÝ test E2E' }),
  ).toBeVisible();
  await option(page, 'A').click();
  await saved(page);
  await finish(page, 'Odevzdat');
  await expect(page.getByText('Procvičování se neboduje', { exact: false })).toBeVisible();
  // Po správné odpovědi otázka ze seznamu chyb zmizí.
  await page.goto(app.url('procvicovani'));
  await expect(page.getByText('Žádné otázky k opakování')).toBeVisible();

  await page.getByLabel('Počet otázek').last().fill('4');
  await page.getByRole('button', { name: 'Spustit výběr' }).click();
  await expect(heading(page, 1)).toBeVisible();
  await expect(page.getByRole('button', { name: /^Úloha \d, bez odpovědi/ })).toHaveCount(4);
  await finish(page, 'Odevzdat');
  await expect(page.getByRole('button', { name: 'Všechny (4)' })).toBeVisible();
});

test('export, úplný reset a import obnoví pokusy', async ({ page, app }, info) => {
  await completeFullTest(page, app);
  await start(page, app, 'Spustit oddíl: Syntetický analytický oddíl', 'synthetic-e2e-b');
  await option(page, 'C').click();
  await saved(page);

  await page.goto(app.url('nastaveni'));
  await page.getByRole('radio', { name: 'Tmavý' }).first().check({ force: true });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Stáhnout zálohu' }).click();
  const file = info.outputPath('zaloha.json');
  await (await download).saveAs(file);
  const backup = JSON.parse(await readFile(file, 'utf8'));
  expect(backup.attempts).toHaveLength(2);
  expect(JSON.stringify(backup)).not.toContain('"correct":"');
  expect(backup.results[0].outcomes).toBeUndefined();

  await page.getByRole('button', { name: 'Smazat všechna data…' }).click();
  await page.getByRole('button', { name: 'Smazat všechno' }).click();
  await expect(page.getByText('Všechna data jsou smazaná.')).toBeVisible();
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  await page.goto(app.url('vysledky'));
  await expect(page.getByText('Zatím žádný odevzdaný pokus')).toBeVisible();

  await page.goto(app.url('nastaveni'));
  await page.getByLabel('Obnovit ze zálohy').setInputFiles(file);
  await expect(page.getByRole('region', { name: 'Obsah zálohy' })).toContainText('Pokusů: 2');
  await page.getByRole('button', { name: 'Sloučit' }).click();
  await expect(page.getByText('Záloha je sloučená.')).toBeVisible();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.goto(app.url('vysledky'));
  await expect(page.getByRole('link', { name: 'Rozbor' })).toHaveCount(1);
  await page.goto(app.url('test'));
  await page.getByRole('link', { name: /Pokračovat/ }).click();
  await expect(option(page, 'C')).toHaveAttribute('aria-pressed', 'true');
});

test('poškozený soubor zálohy nic nezmění', async ({ page, app }) => {
  await page.goto(app.url('nastaveni'));
  await page.getByLabel('Obnovit ze zálohy').setInputFiles({
    name: 'vadna.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"app":"scio-osp-practice"'),
  });
  await expect(page.getByRole('alert')).toContainText('Nic se nezměnilo.');
});

test('jiný klíč u starší verze: jen uložený součet', async ({ page, app }) => {
  await completeFullTest(page, app);
  await app.publish(3);
  await page.reload();
  await expect(page.getByText('Klíč se od vyhodnocení změnil', { exact: false })).toBeVisible();
  await expect(page.getByText('Uložený výsledek: správně 2', { exact: false })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Rozbor úloh' })).toHaveCount(0);
});

for (const theme of ['light', 'dark'] as const) {
  test(`starší verze testu na 1440 px (${theme})`, async ({ page, app }, info) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript((t) => localStorage.setItem('scio-osp-practice:theme', t), theme);
    await completeFullTest(page, app);
    await app.publish(2);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Starší verze obsahu testu' })).toBeVisible();
    await expect(page.getByText('Uložený výsledek: správně 2', { exact: false })).toBeVisible();
    // Změněná první úloha v rozboru není.
    await expect(page.getByRole('button', { name: 'Všechny (5)' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Úloha 1,/ })).toHaveCount(0);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    await page.screenshot({ path: info.outputPath(`starsi-${theme}.png`), fullPage: true });
    await page.goto(app.url('vysledky'));
    await expect(page.getByText('Starší verze obsahu testu')).toBeVisible();
    await page.screenshot({ path: info.outputPath(`historie-${theme}.png`), fullPage: true });
  });
}
