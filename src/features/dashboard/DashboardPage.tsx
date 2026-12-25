import { PageContainer } from '../../components/layout/PageContainer';
import { DevBadge, EmptyState, Panel } from '../../components/ui';
import { BackupReminder } from '../backup/BackupReminder';
import { usePageTitle } from '../../hooks/usePageTitle';

const STATS = [
  { label: 'Dostupné testy', hint: 'Testy jsou na stránce Katalog.' },
  { label: 'Dokončené pokusy', hint: 'Přehled pokusů je na stránce Výsledky.' },
  { label: 'Průměrná úspěšnost', hint: 'Jen z pokusů s ověřeným klíčem.' },
] as const;

export function DashboardPage() {
  usePageTitle('Dashboard');
  return (
    <PageContainer title="Dashboard">
      <p>
        <DevBadge />
      </p>
      <BackupReminder />
      <div className="grid gap-4 sm:grid-cols-3">
        {STATS.map((stat) => (
          <Panel key={stat.label} headingLevel={2} title={stat.label}>
            {/* Chybějící data se nezobrazují jako nula. */}
            <p className="text-2xl font-bold">Nedostatek dat</p>
            <p className="mt-1 text-sm text-muted">{stat.hint}</p>
          </Panel>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Poslední pokusy">
          <EmptyState
            title="Zatím žádné pokusy"
            description="Po prvním odevzdání se zde objeví historie."
          />
        </Panel>
        <Panel title="Trend výsledků">
          <EmptyState
            title="Zatím není dost dat"
            description="Trend vyžaduje vyhodnotitelné pokusy."
          />
        </Panel>
      </div>
      <Panel title="Slabší oblasti">
        <EmptyState
          title="Zatím není dost dat"
          description="Zobrazí se jen u otázek s ověřenými tematickými metadaty."
        />
      </Panel>
    </PageContainer>
  );
}
