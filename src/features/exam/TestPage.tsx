import { PageContainer } from '../../components/layout/PageContainer';
import { Button, DevBadge, EmptyState, Panel } from '../../components/ui';
import { usePageTitle } from '../../hooks/usePageTitle';

/** Pouze vizuální ukázka rozvržení. Počet řádků archu nemá nic společného s reálným testem. */
const SHEET_ROWS = [1, 2, 3, 4, 5] as const;
const OPTIONS = ['A', 'B', 'C', 'D', 'E'] as const;

export function TestPage() {
  usePageTitle('Test');
  return (
    <>
      <section aria-labelledby="stav-oddilu" className="bg-accent text-on-accent">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-end justify-between gap-6 px-4 py-6 sm:px-6">
          <div>
            <h1 id="stav-oddilu" className="text-lg font-bold sm:text-xl">
              Test: stav oddílu zatím není k dispozici
            </h1>
            <p
              className="mt-1 text-6xl font-bold tabular-nums tracking-tight sm:text-8xl"
              role="timer"
              aria-label="Zbývající čas není k dispozici"
            >
              --:--
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:w-44">
            <Button variant="onAccent" disabled title="Testovací engine přijde ve Fázi 3">
              Spustit test
            </Button>
            <Button variant="onAccentOutline" disabled title="Testovací engine přijde ve Fázi 3">
              Ukončit oddíl
            </Button>
          </div>
        </div>
      </section>

      <PageContainer title="Testovací prostředí">
        <p>
          <DevBadge />
        </p>
        <div className="grid items-start gap-5 lg:grid-cols-[1fr_22rem]">
          <Panel title="Otázka" dashed className="min-h-80">
            <EmptyState
              title="Zde se zobrazí obrázek otázky"
              description="Žádný test není vybrán. Otázky, počty ani limity se načtou z metadat testu (Fáze 2 a 3)."
            />
          </Panel>

          <Panel title="Záznamový arch" aria-label="Záznamový arch (vývojová ukázka)">
            <p className="mb-3 text-xs text-muted">
              Ukázka rozvržení. Čísla řádků jsou smyšlená a nepatří k žádnému testu.
            </p>
            <ol className="flex flex-col gap-2">
              {SHEET_ROWS.map((row) => (
                <li key={row} className="flex items-center gap-2">
                  <span className="w-6 text-right text-sm font-bold tabular-nums">{row}</span>
                  {OPTIONS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      disabled
                      aria-label={`Otázka ${row}, možnost ${option}`}
                      className="size-9 rounded-full border border-border text-sm font-semibold text-muted disabled:cursor-not-allowed"
                    >
                      {option}
                    </button>
                  ))}
                </li>
              ))}
            </ol>
          </Panel>
        </div>
      </PageContainer>
    </>
  );
}
