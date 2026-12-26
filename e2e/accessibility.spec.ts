import AxeBuilder from '@axe-core/playwright';
import type { Page, TestInfo } from '@playwright/test';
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

async function scan(page: Page, info: TestInfo, state: string) {
  await expect(page.locator('main h1').first()).toBeVisible();
  await expect(page.locator('main [role="status"] .animate-spin')).toHaveCount(0);
  const { violations } = await new AxeBuilder({ page }).analyze();
  const summary = violations.map(
    (v) =>
      `${state}: ${v.id} (${v.impact}) ${v.nodes
        .map((n) => `${n.target.join(' ')} — ${n.failureSummary}`)
        .slice(0, 3)
        .join(' | ')}`,
  );
  expect.soft(summary, `${state} (${info.project.name})`).toEqual([]);
}

for (const theme of ['light', 'dark'] as const) {
  test(`axe: všechny stránky a stavy (${theme})`, async ({ page, context, app }, info) => {
    test.setTimeout(120_000);
    // Bez přechodů barev, jinak axe měří kontrast uprostřed animace.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await context.addInitScript((t) => localStorage.setItem('scio-osp-practice:theme', t), theme);
    const visit = async (route: string) => {
      await page.goto(app.url(route));
      await scan(page, info, `/${route}`);
    };
    for (const route of ['', 'katalog', 'test', 'procvicovani', 'vysledky', 'nastaveni'])
      await visit(route);
    await visit('katalog/synthetic-e2e');
    await visit('neni');
    await visit('pokus/neni');

    await page.goto(app.url('katalog/synthetic-e2e'));
    await page.getByRole('button', { name: 'Spustit celý test' }).click();
    await scan(page, info, 'dialog spuštění');
    await page.getByRole('button', { name: 'Spustit čas' }).click();
    await option(page, 'A').click();
    await page.getByRole('button', { name: '★ K návratu' }).click();
    await saved(page);
    await scan(page, info, 'řešení');
    const second = await context.newPage();
    await second.goto(page.url());
    await expect(second.getByText('Tento pokus je otevřený v jiné záložce')).toBeVisible();
    await scan(second, info, 'jiná záložka');
    await second.close();
    await page.getByRole('button', { name: 'Ukončit oddíl' }).click();
    await scan(page, info, 'dialog ukončení');
    await page.getByRole('dialog').getByRole('button', { name: 'Ukončit oddíl' }).click();
    await scan(page, info, 'pauza');
    await page.getByRole('button', { name: /^Spustit: / }).click();
    await finish(page, 'Odevzdat');
    await expect(page.locator('[data-score]')).toBeVisible();
    await scan(page, info, 'výsledek a rozbor');

    for (const route of ['', 'vysledky', 'procvicovani', 'nastaveni']) await visit(route);
    await page.goto(app.url('vysledky'));
    await page.getByRole('button', { name: /^Smazat pokus / }).click();
    await scan(page, info, 'dialog smazání');
    await app.publish(2);
    await page.goto(app.url('vysledky'));
    await page.reload();
    await page.getByRole('link', { name: 'Rozbor' }).click();
    await expect(page.getByRole('heading', { name: 'Starší verze obsahu testu' })).toBeVisible();
    await scan(page, info, 'starší verze');
  });
}

/** Prvek s fokusem a to, jestli je na něm (nebo na jeho popisku) vidět obrys. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return { name: 'body', visible: false, inDialog: false };
    const ring = (e: Element) => {
      const s = getComputedStyle(e);
      return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2;
    };
    const label = el.closest('label');
    return {
      name: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 60),
      visible: ring(el) || (label !== null && ring(label)),
      inDialog: el.closest('dialog[open]') !== null,
    };
  });

/** Dojde tabulátorem na prvek; každá zastávka cestou musí mít viditelný fokus. */
async function tabTo(page: Page, name: RegExp) {
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press('Tab');
    const at = await focused(page);
    // Za posledním prvkem stránky jde fokus do lišty prohlížeče.
    if (at.name === 'body') continue;
    expect(at.visible, `není vidět fokus na „${at.name}“`).toBe(true);
    if (name.test(at.name)) return;
  }
  throw new Error(`Tabulátorem se nedá dojít na ${name}.`);
}

async function press(page: Page, name: RegExp, key = 'Enter') {
  await tabTo(page, name);
  await page.keyboard.press(key);
}

/** Dialog drží fokus: několik Tabů dopředu i zpět z něj neuteče. */
async function trapped(page: Page) {
  await expect(page.getByRole('dialog')).toBeVisible();
  for (const key of ['Tab', 'Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    const at = await focused(page);
    if (at.name !== 'body') expect(at.inDialog, `fokus utekl na „${at.name}“`).toBe(true);
  }
}

/** Fokus i obrys v jednom čtení; Firefox je po zapnutí tlačítka může měnit ještě při překreslení. */
const expectFocus = async (page: Page, name: RegExp) => {
  await expect
    .poll(() => focused(page), { message: `fokus s obrysem na ${name}` })
    .toMatchObject({ name: expect.stringMatching(name), visible: true });
};

test('celý průchod jen klávesnicí', async ({ page, app }) => {
  await page.goto(app.url('katalog'));
  await expect(page.locator('main h1')).toBeVisible();
  await press(page, /^Přeskočit na obsah$/);
  await expect(page).toHaveURL(/#\/katalog$/);
  await press(page, /^SYNTETICKÝ test E2E/);
  await expect(page.getByRole('button', { name: 'Spustit celý test' })).toBeVisible();
  await press(page, /^Spustit celý test$/);
  await trapped(page);
  await page.keyboard.press('Escape');
  await expectFocus(page, /^Spustit celý test$/);
  await page.keyboard.press('Enter');
  await press(page, /^Spustit čas$/);
  await expect(heading(page, 1)).toBeVisible();

  await press(page, /^Možnost A$/, 'Space');
  await press(page, /^Další →$/);
  await expect(heading(page, 2)).toBeVisible();
  await page.keyboard.press('Enter');
  // Na poslední úloze se „Další“ vypne; fokus nesmí spadnout na stránku.
  await expect(heading(page, 3)).toBeVisible();
  await expectFocus(page, /Předchozí|Zrušit/);
  await page.keyboard.press('b');
  await expectFocus(page, /Předchozí|Zrušit/);
  await press(page, /^Zrušit odpověď$/);
  await expect(page.getByRole('button', { name: 'Úloha 3, bez odpovědi' })).toBeVisible();
  await expect.poll(async () => (await focused(page)).name).not.toBe('body');

  await press(page, /^Ukončit oddíl$/);
  await trapped(page);
  await page.keyboard.press('Escape');
  await expectFocus(page, /^Ukončit oddíl$/);
  await page.keyboard.press('Enter');
  await press(page, /^Ukončit oddíl$/);
  await expect(page.getByRole('heading', { name: /^Připraveno:/ })).toBeVisible();
  await expect.poll(async () => (await focused(page)).name).not.toBe('body');
  await press(page, /^Spustit: /);
  await expect(heading(page, 4)).toBeVisible();
  await press(page, /^Odevzdat$/);
  await press(page, /^Odevzdat$/);
  await expect(page.locator('[data-score]')).toBeVisible();
  await expect.poll(async () => (await focused(page)).name).not.toBe('body');

  await press(page, /^Úloha 2,/);
  await press(page, /^Přiblížit$/);
  await press(page, /^Dokončené pokusy$/);
  await press(page, /^Smazat pokus /);
  await trapped(page);
  await press(page, /^Smazat$/);
  await expect(page.getByText('Zatím žádný odevzdaný pokus')).toBeVisible();
  await expect.poll(async () => (await focused(page)).name).not.toBe('body');

  await press(page, /^Nastavení$/);
  await tabTo(page, /Světlý|^INPUT$/);
  await press(page, /^Smazat všechna data…$/);
  await trapped(page);
  await page.keyboard.press('Escape');
  await expectFocus(page, /^Smazat všechna data…$/);
});

test('vypínač vzhledu jde ovládat šipkami', async ({ page, app }) => {
  await page.goto(app.url('nastaveni'));
  await expect(page.locator('main h1')).toBeVisible();
  await page.locator('main input[value="light"]').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('html')).toHaveClass(/dark/);
  expect((await focused(page)).visible).toBe(true);
});

test('fokus po smazání v rozpracovaném výběru zůstane na stránce', async ({ page, app }) => {
  await completeFullTest(page, app);
  await start(page, app, 'Spustit oddíl: Syntetický verbální oddíl', 'synthetic-e2e-b');
  await page.goto(app.url('katalog/synthetic-e2e-b'));
  const discard = page.getByRole('button', { name: /Zahodit/ }).first();
  await discard.focus();
  await page.keyboard.press('Enter');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Zahodit/ })
    .press('Enter');
  await expect(discard).toHaveCount(0);
  await expect.poll(async () => (await focused(page)).name).not.toBe('body');
});

test('na 390 px nic nepřetéká do strany', async ({ page, app }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fits = async (state: string) => {
    await expect(page.locator('main h1').first()).toBeVisible();
    const over = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(over, state).toBe(0);
  };
  await completeFullTest(page, app);
  await fits('rozbor');
  for (const route of [
    '',
    'katalog',
    'katalog/synthetic-e2e',
    'test',
    'procvicovani',
    'vysledky',
    'nastaveni',
  ]) {
    await page.goto(app.url(route));
    await fits(route);
  }
  await start(page, app);
  await fits('řešení');
});

test('tlačítko vypnuté jen po dobu práce si fokus ponechá', async ({ page, app }) => {
  await completeFullTest(page, app);
  await page.goto(app.url('nastaveni'));
  const exportButton = page.getByRole('button', { name: 'Stáhnout zálohu' });
  const download = page.waitForEvent('download');
  await exportButton.focus();
  await page.keyboard.press('Enter');
  const file = await (await download).path();
  await expect(page.getByText(/^Záloha .* obsahuje/)).toBeVisible();
  await expectFocus(page, /^Stáhnout zálohu$/);

  await page.getByLabel('Obnovit ze zálohy').setInputFiles(file);
  const replace = page.getByRole('button', { name: 'Nahradit všechna data…' });
  await replace.focus();
  await page.keyboard.press('Enter');
  await trapped(page);
  await page.keyboard.press('Escape');
  await expectFocus(page, /^Nahradit všechna data…$/);

  await page.goto(app.url('katalog/synthetic-e2e'));
  const check = page.getByRole('button', { name: 'Zkontrolovat obrázky' });
  await check.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('obrázků je dostupných', { exact: false })).toBeVisible();
  await expectFocus(page, /^Zkontrolovat obrázky$/);
});
