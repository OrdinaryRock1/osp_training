import { useState } from 'react';
import { PageContainer } from '../../components/layout/PageContainer';
import {
  Badge,
  Button,
  Dialog,
  DevBadge,
  EmptyState,
  ErrorState,
  LoadingState,
  Panel,
  Tabs,
} from '../../components/ui';
import { usePageTitle } from '../../hooks/usePageTitle';

/** Dostupná jen ve vývojovém režimu (viz router); do produkčního buildu se nezahrnuje. */
export function ComponentGallery() {
  usePageTitle('Komponenty');
  const [open, setOpen] = useState(false);
  return (
    <PageContainer title="Galerie komponent (jen vývoj)">
      <Panel title="Button">
        <div className="flex flex-wrap gap-2">
          <Button variant="primary">Primární</Button>
          <Button>Sekundární</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Nebezpečná</Button>
          <Button disabled>Neaktivní</Button>
          <Button size="sm">Malé</Button>
        </div>
      </Panel>
      <Panel title="Badge">
        <div className="flex flex-wrap gap-2">
          <Badge>Neutrální</Badge>
          <Badge tone="accent">Akcent</Badge>
          <Badge tone="danger">Chyba</Badge>
          <DevBadge />
        </div>
      </Panel>
      <Panel title="Tabs">
        <Tabs
          label="Ukázka záložek"
          items={[
            { id: 'a', label: 'První', content: <p>Obsah první záložky.</p> },
            { id: 'b', label: 'Druhá', content: <p>Obsah druhé záložky.</p> },
          ]}
        />
      </Panel>
      <Panel title="Dialog">
        <Button onClick={() => setOpen(true)}>Otevřít dialog</Button>
        <Dialog
          open={open}
          onClose={() => setOpen(false)}
          title="Ukázkový dialog"
          actions={
            <>
              <Button onClick={() => setOpen(false)}>Zrušit</Button>
              <Button variant="primary" onClick={() => setOpen(false)}>
                Potvrdit
              </Button>
            </>
          }
        >
          Toto je jen ukázka potvrzovacího dialogu.
        </Dialog>
      </Panel>
      <Panel title="Stavy">
        <div className="grid gap-4 md:grid-cols-3">
          <EmptyState title="Prázdný stav" description="Popis prázdného stavu." />
          <ErrorState description="Popis chyby." onRetry={() => {}} />
          <LoadingState />
        </div>
      </Panel>
    </PageContainer>
  );
}
