import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { CatalogProvider } from '../../app/CatalogProvider';
import { routes } from '../../app/router';
import { ServicesContext } from '../../app/services-context';
import { ThemeProvider } from '../../app/ThemeProvider';
import { createRepository, type Repository } from '../../data/db/repository';
import { createAttempt } from '../../domain/attempt';
import type { CatalogItem } from '../../domain/catalogItem';
import type { TestDefinition } from '../../domain/testDefinition';
import { makeLocks, makeTimedTest } from '../../test/fixtures';

const T0 = 1_700_000_000_000;
let clock: number;
let repository: Repository;
let locks: ReturnType<typeof makeLocks>;

beforeEach(() => {
  clock = T0;
  repository = createRepository({ factory: new IDBFactory() });
  locks = makeLocks();
  sessionStorage.clear();
  window.scrollTo = () => {};
});

const item = (patch: (t: TestDefinition) => void = () => {}): CatalogItem => {
  const test = makeTimedTest();
  patch(test);
  return {
    id: test.id,
    status: test.metadata.verified ? 'ready' : 'upcoming',
    test,
    baseUrl: `https://h.test/tests/${test.id}/`,
    diagnostics: [],
  };
};

function open(path: string, entry = item(), strict = false) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const load = async () => [entry];
  const app = (
    <ServicesContext.Provider value={{ repository, locks, now: () => clock }}>
      <ThemeProvider>
        <CatalogProvider load={load}>
          <RouterProvider router={router} />
        </CatalogProvider>
      </ThemeProvider>
    </ServicesContext.Provider>
  );
  return render(strict ? <StrictMode>{app}</StrictMode> : app);
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const wake = () => act(() => void window.dispatchEvent(new Event('focus')));
const seed = (mode: 'full_test' | 'untimed_practice' = 'full_test') =>
  repository.createAttempt(
    createAttempt(makeTimedTest(), {
      id: 'a1',
      mode,
      sectionId: mode === 'full_test' ? null : 'verbal',
      now: T0,
    }),
  );
const saved = () =>
  waitFor(() => expect(document.querySelector('[data-save]')).toHaveTextContent('Uloženo'));

it('celý test od spuštění po odevzdání; výsledek neukazuje nic než počet', async () => {
  const user = userEvent.setup();
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  open('/katalog/synthetic-timed');
  await user.click(await screen.findByRole('button', { name: 'Spustit celý test' }));
  await user.click(button('Spustit čas'));
  expect(await screen.findByRole('timer')).toHaveTextContent('01:00');
  expect(screen.getByRole('img')).toHaveAttribute(
    'src',
    'https://h.test/tests/synthetic-timed/questions/tq-1.png',
  );
  await user.click(button('Možnost A'));
  await user.click(button('Další →'));
  // Úloha se dvěma skupinami: jen jedna odpověď = neúplná.
  const second = screen.getByRole('group', { name: '2. výběr (E–H)' });
  expect(within(second).getAllByRole('button')).toHaveLength(4);
  await user.click(within(second).getByRole('button', { name: 'Možnost F' }));
  await user.click(button('★ K návratu'));
  expect(button('Úloha 2, neúplná odpověď, označená k návratu')).toHaveAttribute(
    'data-state',
    'partial',
  );
  await saved();

  await user.click(button('Ukončit oddíl'));
  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveTextContent('Zodpovězeno 1 z 3.');
  expect(dialog).toHaveTextContent('Nezodpovězené (1): 3');
  expect(dialog).toHaveTextContent('Neúplné (1): 2');
  expect(dialog).toHaveTextContent('Označené k návratu (1): 2');
  await user.click(within(dialog).getByRole('button', { name: 'Ukončit oddíl' }));

  // Pauza: druhý oddíl sám neběží.
  const next = await screen.findByRole('button', { name: 'Spustit: Syntetický analytický' });
  clock += 3_600_000;
  wake();
  expect(screen.queryByRole('timer')).not.toBeInTheDocument();
  await user.click(next);
  expect(await screen.findByRole('timer')).toHaveTextContent('01:30');
  expect(screen.getByRole('heading', { name: 'Úloha 4' })).toBeInTheDocument();
  await user.click(button('Odevzdat'));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Odevzdat' }));

  expect(await screen.findByText('Zodpovězeno 1 z 5')).toBeInTheDocument();
  expect(screen.getByText('Klíč odpovědí není k dispozici')).toBeInTheDocument();
  expect(screen.queryByRole('group', { name: 'Odpověď' })).not.toBeInTheDocument();
  expect(fetchSpy).not.toHaveBeenCalled();
  fetchSpy.mockRestore();
});

it('klávesnice: písmeno vybere a zruší ve správné skupině, šipky přecházejí, M označí', async () => {
  await seed();
  open('/pokus/a1');
  await screen.findByRole('timer');
  fireEvent.keyDown(window, { key: 'ArrowLeft' });
  fireEvent.keyDown(window, { key: 'ArrowRight' });
  expect(screen.getByRole('heading', { name: 'Úloha 2' })).toBeInTheDocument();
  fireEvent.keyDown(window, { key: 'b' });
  fireEvent.keyDown(window, { key: 'G' });
  expect(button('Možnost B')).toHaveAttribute('aria-pressed', 'true');
  expect(button('Možnost G')).toHaveAttribute('aria-pressed', 'true');
  expect(button(/^Úloha 2/)).toHaveAttribute('data-state', 'answered');
  fireEvent.keyDown(window, { key: 'b' });
  expect(button('Možnost B')).toHaveAttribute('aria-pressed', 'false');
  fireEvent.keyDown(window, { key: 'm' });
  expect(button('★ K návratu')).toHaveAttribute('aria-pressed', 'true');
  fireEvent.keyDown(window, { key: 'a', ctrlKey: true });
  expect(button('Možnost A')).toHaveAttribute('aria-pressed', 'false');
  await userEvent.click(button('Zrušit odpověď'));
  expect(button(/^Úloha 2/)).toHaveAttribute('data-state', 'empty');
  await userEvent.click(button('Ukončit oddíl'));
  fireEvent.keyDown(window, { key: 'a' });
  expect(button(/^Úloha 2/)).toHaveAttribute('data-state', 'empty');
});

it('obnovení stránky vrátí odpovědi, čas i úlohu; po uspání se oddíl uzavře', async () => {
  await seed();
  const first = open('/pokus/a1');
  await screen.findByRole('timer');
  await userEvent.click(button(/^Úloha 3/));
  await userEvent.click(button('Možnost C'));
  await saved();
  first.unmount();
  clock += 20_000;
  open('/pokus/a1');
  expect(await screen.findByRole('timer')).toHaveTextContent('00:40');
  expect(screen.getByRole('heading', { name: 'Úloha 3' })).toBeInTheDocument();
  expect(button('Možnost C')).toHaveAttribute('aria-pressed', 'true');
  clock += 40_000;
  wake();
  expect(await screen.findByText(/čas vypršel/)).toBeInTheDocument();
  expect(button('Spustit: Syntetický analytický')).toBeInTheDocument();
});

it('selhání zápisu je vidět a jde opakovat', async () => {
  await seed();
  vi.spyOn(repository, 'saveResponse').mockRejectedValueOnce(new Error('Zápis selhal.'));
  open('/pokus/a1');
  await screen.findByRole('timer');
  await userEvent.click(button('Možnost D'));
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Odpovědi nejsou uložené');
  expect(document.querySelector('[data-save]')).toHaveTextContent('Neuloženo');
  expect(button('Možnost D')).toHaveAttribute('aria-pressed', 'true');
  await userEvent.click(button('Uložit znovu'));
  await saved();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('prošlý pokus je ve výsledcích, i když ho po vypršení nikdo neotevřel', async () => {
  await repository.createAttempt(
    createAttempt(makeTimedTest(), { id: 'a1', mode: 'section', sectionId: 'verbal', now: T0 }),
  );
  clock += 3_600_000;
  open('/vysledky');
  expect(await screen.findByRole('link', { name: 'Zobrazit' })).toBeInTheDocument();
});

it('odchod s neuloženou odpovědí se zeptá; po uložení odejde bez ptaní', async () => {
  await seed();
  const save = vi.spyOn(repository, 'saveResponse').mockRejectedValue(new Error('Zápis selhal.'));
  open('/pokus/a1');
  await screen.findByRole('timer');
  await userEvent.click(button('Možnost D'));
  await screen.findByRole('alert');
  const leave = () => userEvent.click(screen.getByRole('link', { name: 'Opustit obrazovku' }));
  await leave();
  const dialog = await screen.findByRole('dialog', { name: 'Odejít bez uložení?' });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Zůstat' }));
  expect(button('Možnost D')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  save.mockRestore();
  await userEvent.click(button('Uložit znovu'));
  await saved();
  await leave();
  expect(await screen.findByText('Rozpracované pokusy')).toBeInTheDocument();
  const loaded = await repository.loadAttempt('a1');
  expect([...loaded!.responses.values()][0]!.answers).toEqual({ g1: 'D' });
});

it('StrictMode (vývojový server): pokus se otevře, uloží a znovu načte', async () => {
  await seed();
  const first = open('/pokus/a1', item(), true);
  await screen.findByRole('timer');
  await userEvent.click(button('Možnost C'));
  await saved();
  first.unmount();
  open('/pokus/a1', item(), true);
  await screen.findByRole('timer');
  expect(button('Možnost C')).toHaveAttribute('aria-pressed', 'true');
});

it('druhá záložka pokus neotevře, dokud ho drží první', async () => {
  await seed();
  const first = open('/pokus/a1');
  await screen.findByRole('timer');
  const second = open('/pokus/a1');
  const inSecond = within(second.container);
  expect(await inSecond.findByText(/otevřený v jiné záložce/)).toBeInTheDocument();
  expect(inSecond.queryByRole('button', { name: /^Možnost/ })).not.toBeInTheDocument();
  first.unmount();
  expect(await inSecond.findByRole('timer')).toBeInTheDocument();
});

it('přiblížení nemění odpověď a drží i po přechodu', async () => {
  await seed();
  open('/pokus/a1');
  await screen.findByRole('timer');
  await userEvent.click(button('Možnost A'));
  await userEvent.click(button('Přiblížit'));
  expect(button(/^Přiblížení 150 %/)).toBeInTheDocument();
  expect(button('Možnost A')).toHaveAttribute('aria-pressed', 'true');
  await userEvent.click(button('Další →'));
  await userEvent.click(button('← Předchozí'));
  expect(button('Možnost A')).toHaveAttribute('aria-pressed', 'true');
});

it('nenačtený obrázek má viditelnou chybu', async () => {
  await seed();
  open('/pokus/a1');
  fireEvent.error(await screen.findByRole('img'));
  expect(screen.getByText('Obrázek úlohy se nepodařilo načíst')).toBeInTheDocument();
  await userEvent.click(button('Zkusit znovu'));
  expect(screen.getByRole('img')).toBeInTheDocument();
});

it('procvičování nemá časovač', async () => {
  await seed('untimed_practice');
  open('/pokus/a1');
  expect(await screen.findByText('Bez limitu')).toBeInTheDocument();
  clock += 1e10;
  wake();
  expect(screen.queryByRole('timer')).not.toBeInTheDocument();
  expect(button('Možnost A')).toBeEnabled();
});

it('změněný test: pokus nejde řešit, odpovědi zůstanou a jde zahodit', async () => {
  await seed();
  open(
    '/pokus/a1',
    item((t) => (t.contentVersion = 'v2')),
  );
  expect(await screen.findByText('V pokusu nejde pokračovat')).toBeInTheDocument();
  await userEvent.click(button('Zahodit pokus'));
  expect(await screen.findByText('Pokus byl zahozen')).toBeInTheDocument();
});

it('neověřený test nejde spustit ani otevřít; náhled je označený a nic neukládá', async () => {
  const unverified = item((t) => (t.metadata.verified = false));
  await seed();
  const attempt = open('/pokus/a1', unverified);
  expect(await screen.findByText('V pokusu nejde pokračovat')).toBeInTheDocument();
  attempt.unmount();
  const save = vi.spyOn(repository, 'saveResponse');
  open('/dev/nahled/synthetic-timed', unverified);
  expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(
    'INTERNÍ NÁHLED: NEOVĚŘENÝ test',
  );
  await userEvent.click(button('Možnost A'));
  expect(button(/^Úloha 1/)).toHaveAttribute('data-state', 'answered');
  expect(save).not.toHaveBeenCalled();
});

it('rozpracovaný pokus jde najít v seznamu a zahodit, jen když není otevřený jinde', async () => {
  await seed();
  const running = open('/pokus/a1');
  await screen.findByRole('timer');
  const list = open('/test');
  const inList = within(list.container);
  const discard = async () => {
    await userEvent.click(await inList.findByRole('button', { name: 'Zahodit' }));
    await userEvent.click(
      within(inList.getByRole('dialog')).getByRole('button', { name: 'Zahodit' }),
    );
  };
  await discard();
  expect(await inList.findByText(/otevřený v jiné záložce/)).toBeInTheDocument();
  running.unmount();
  await discard();
  expect(await inList.findByText('Žádný rozpracovaný pokus')).toBeInTheDocument();
});
