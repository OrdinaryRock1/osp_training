import { PageContainer } from '../../components/layout/PageContainer';
import { Panel } from '../../components/ui';
import { isSubmitted } from '../../domain/evaluation';
import { usePageTitle } from '../../hooks/usePageTitle';
import { AttemptsPanel } from '../exam/AttemptsPanel';

export function ResultsPage() {
  usePageTitle('Výsledky');
  return (
    <PageContainer title="Výsledky">
      <Panel title="Dokončené pokusy">
        <p className="mb-3 text-sm text-muted">Výsledek a rozbor se ukáže po otevření pokusu.</p>
        <AttemptsPanel
          filter={isSubmitted}
          empty="Zatím žádný odevzdaný pokus"
          description="Odevzdané pokusy se ukládají jen v tomto prohlížeči."
        />
      </Panel>
    </PageContainer>
  );
}
