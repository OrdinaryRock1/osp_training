import { PageContainer } from '../../components/layout/PageContainer';
import { DevBadge, EmptyState, Panel, Tabs } from '../../components/ui';
import { usePageTitle } from '../../hooks/usePageTitle';

export function ResultsPage() {
  usePageTitle('Výsledky');
  return (
    <PageContainer title="Výsledky">
      <p>
        <DevBadge />
      </p>
      <Panel>
        <Tabs
          label="Sekce výsledků"
          items={[
            {
              id: 'prehled',
              label: 'Přehled',
              content: (
                <EmptyState
                  title="Zatím žádný odevzdaný pokus"
                  description="Vyhodnocení se zobrazí jen tehdy, pokud je k dispozici ověřený klíč odpovědí."
                />
              ),
            },
            {
              id: 'rozbor',
              label: 'Rozbor otázek',
              content: (
                <EmptyState
                  title="Rozbor není k dispozici"
                  description="Rozbor vyžaduje odevzdaný pokus (Fáze 3) a vyhodnocení (Fáze 4)."
                />
              ),
            },
            {
              id: 'historie',
              label: 'Historie',
              content: (
                <EmptyState
                  title="Historie je prázdná"
                  description="Pokusy se budou ukládat lokálně v IndexedDB."
                />
              ),
            },
          ]}
        />
      </Panel>
    </PageContainer>
  );
}
