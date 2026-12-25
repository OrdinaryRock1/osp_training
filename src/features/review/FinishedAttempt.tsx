import { Link } from 'react-router-dom';
import { PageContainer } from '../../components/layout/PageContainer';
import { Button, ErrorState, LoadingState, Panel } from '../../components/ui';
import { summarize, type Attempt, type QuestionResponse } from '../../domain/attempt';
import { isValid, type ValidCatalogItem } from '../../domain/catalogItem';
import { useAttempts } from '../../hooks/useAttempts';
import { useCatalog } from '../../hooks/useCatalog';
import { useEvaluation } from '../../hooks/useEvaluation';
import { StartButton } from '../exam/StartButton';
import { QuestionReviewPanel } from './QuestionReviewPanel';
import { ScoreSummary } from './ScoreSummary';

interface Props {
  attempt: Attempt;
  responses: ReadonlyMap<string, QuestionResponse>;
}

/** Odevzdaný pokus: výsledek, rozbor a opakování. Pokus se tu jen čte. */
export function FinishedAttempt({ attempt, responses }: Props) {
  const { state, reload } = useCatalog();
  const item = state.status === 'ready' ? state.items.find((i) => i.id === attempt.testId) : null;
  return (
    <PageContainer title={attempt.testTitle}>
      <p className="font-semibold">
        {attempt.status === 'auto_submitted' ? 'Čas vypršel, pokus je odevzdaný' : 'Odevzdáno'}
      </p>
      {state.status === 'loading' ? (
        <LoadingState label="Načítám test…" />
      ) : state.status === 'error' ? (
        <ErrorState
          title="Test se nepodařilo načíst"
          description="Uložené odpovědi zůstaly zachované."
          onRetry={reload}
        />
      ) : (
        <>
          <Result
            attempt={attempt}
            responses={responses}
            item={item && isValid(item) ? item : null}
          />
          {item?.status === 'ready' && <Repeat item={item} />}
        </>
      )}
      <p className="flex flex-wrap gap-4 text-sm font-semibold text-accent-text underline">
        <Link to="/vysledky">Dokončené pokusy</Link>
        <Link to="/katalog">Katalog testů</Link>
      </p>
    </PageContainer>
  );
}

function Result({ attempt, responses, item }: Props & { item: ValidCatalogItem | null }) {
  const { evaluation: e, retry } = useEvaluation(attempt, responses, item);
  if (!e) return <LoadingState label="Vyhodnocuji pokus…" />;
  if (e.status === 'ready')
    return (
      <>
        {e.saveError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-danger px-4 py-2 text-sm font-semibold text-on-danger"
          >
            <span>Výsledek se nepodařilo uložit. {e.saveError}</span>
            <Button size="sm" onClick={retry}>
              Uložit znovu
            </Button>
          </div>
        )}
        <ScoreSummary evaluation={e.evaluation} evaluatedAt={e.result?.evaluatedAt ?? null} />
        {item && <QuestionReviewPanel evaluation={e.evaluation} item={item} />}
      </>
    );
  const s = summarize(
    attempt.sections.flatMap((x) => x.questions),
    responses,
  );
  return (
    <Panel title="Výsledek zatím nejde zobrazit">
      {e.status === 'not_available' && (
        <ul className="flex flex-col gap-1">
          {e.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      {e.status === 'waiting' && (
        <p>
          Máte rozpracovaný jiný pokus téhož testu. Správné odpovědi se načtou, až ho odevzdáte nebo
          zahodíte.{' '}
          <Link to={`/pokus/${e.runningId}`} className="font-semibold text-accent-text underline">
            Otevřít rozpracovaný pokus
          </Link>
        </p>
      )}
      {e.status === 'failed' && (
        <ErrorState
          title="Klíč odpovědí se nepodařilo načíst"
          description={e.message}
          onRetry={retry}
        />
      )}
      <p className="mt-3 text-sm text-muted">
        Zodpovězeno {s.answered} z {s.total}. Odpovědi zůstávají uložené a pokus půjde vyhodnotit
        později.
      </p>
    </Panel>
  );
}

function Repeat({ item }: { item: ValidCatalogItem }) {
  const { state } = useAttempts();
  const attempts =
    state.status === 'ready'
      ? state.attempts.filter((a) => a.testId === item.id && a.status === 'in_progress')
      : [];
  return (
    <Panel title="Zkusit znovu">
      <p className="mb-3 text-sm text-muted">Založí nový pokus. Tento zůstane beze změny.</p>
      <div className="flex flex-wrap gap-2">
        <StartButton
          test={item.test}
          mode="full_test"
          attempts={attempts}
          label="Opakovat celý test"
          variant="primary"
        />
        {[...item.test.sections]
          .sort((a, b) => a.order - b.order)
          .map((section) => (
            <StartButton
              key={section.id}
              test={item.test}
              mode="section"
              section={section}
              attempts={attempts}
              label="Opakovat oddíl"
              showSection
            />
          ))}
      </div>
    </Panel>
  );
}
