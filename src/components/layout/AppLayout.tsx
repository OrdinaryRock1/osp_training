import { Outlet } from 'react-router-dom';
import { MainNav } from './MainNav';
import { ThemeSwitcher } from './ThemeSwitcher';

export function AppLayout() {
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#obsah"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-on-primary"
      >
        Přeskočit na obsah
      </a>

      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-4 sm:px-6">
          <div>
            <p className="text-2xl font-bold tracking-tight sm:text-3xl">OSP trénink</p>
            <p className="text-xs text-muted">Soukromé procvičování · vývojová verze</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <MainNav variant="top" />
            <ThemeSwitcher />
          </div>
        </div>
      </header>

      <main id="obsah" tabIndex={-1} className="flex-1 pb-20 outline-none md:pb-0">
        <Outlet />
      </main>

      <MainNav variant="bottom" />
    </div>
  );
}
