import { PageContainer } from '../../components/layout/PageContainer';
import { ThemeSwitcher } from '../../components/layout/ThemeSwitcher';
import { Panel } from '../../components/ui';
import { usePageTitle } from '../../hooks/usePageTitle';

export function SettingsPage() {
  usePageTitle('Nastavení');
  return (
    <PageContainer title="Nastavení">
      <Panel title="Vzhled">
        <p className="mb-3 text-sm text-muted">
          Výchozí je světlý režim. Volba „Systém“ následuje nastavení operačního systému.
        </p>
        <ThemeSwitcher />
      </Panel>
      <Panel title="Lokální data">
        <p className="text-sm text-muted">
          Export a import zálohy, vymazání historie a výchozí režim procvičování budou dostupné po
          zavedení lokálního ukládání (Fáze 3 a 5). Žádná data se neodesílají mimo prohlížeč.
        </p>
      </Panel>
    </PageContainer>
  );
}
