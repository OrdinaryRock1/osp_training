import { PageContainer } from '../../components/layout/PageContainer';
import { Panel } from '../../components/ui';
import type { Attempt } from '../../domain/attempt';
import { usePageTitle } from '../../hooks/usePageTitle';
import { AttemptsPanel } from '../exam/AttemptsPanel';

const finished = (a: Attempt) => a.status === 'submitted' || a.status === 'auto_submitted';

export function ResultsPage() {
  usePageTitle('Výsledky');
  return (
    <PageContainer title="Výsledky">
      <Panel title="Dokončené pokusy">
        <p className="mb-3 text-sm text-muted">Klíč odpovědí není k dispozici.</p>
        <AttemptsPanel
          filter={finished}
          empty="Zatím žádný odevzdaný pokus"
          description="Odevzdané pokusy se ukládají jen v tomto prohlížeči."
        />
      </Panel>
    </PageContainer>
  );
}
