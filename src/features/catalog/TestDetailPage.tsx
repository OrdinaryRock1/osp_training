import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { PageContainer } from '../../components/layout/PageContainer';
import { Button, ErrorState, LoadingState, Panel } from '../../components/ui';
import { checkImages, type ImageCheckResult } from '../../data/catalog/checkImages';
import {
  isValid,
  UNSPECIFIED,
  upcomingReason,
  type ValidCatalogItem,
} from '../../domain/catalogItem';
import { multiGroupText, scoringText } from '../../domain/evaluation';
import { countQuestions } from '../../domain/testDefinition';
import { useAttempts } from '../../hooks/useAttempts';
import { useCatalog } from '../../hooks/useCatalog';
import { usePageTitle } from '../../hooks/usePageTitle';
import { formatTimeLimit, pluralQuestions } from '../../lib/format';
import { AttemptItems } from '../exam/AttemptItems';
import { StartButton } from '../exam/StartButton';
import { SyntheticBadge, itemStatusBadge, keyStatusText } from './CatalogStatus';

function ImageCheck({ item }: { item: ValidCatalogItem }) {
  const [state, setState] = useState<
    { status: 'idle' } | { status: 'running' } | { status: 'done'; result: ImageCheckResult }
  >({ status: 'idle' });

  const run = async () => {
    setState({ status: 'running' });
    setState({ status: 'done', result: await checkImages(item) });
  };

  return (
    <Panel title="Kontrola obrázků otázek" headingLevel={2}>
      <p className="mb-3 text-sm text-muted">
        Ověří, že všechny obrázky uvedené v definici existují. Spouští se pouze na vyžádání.
      </p>
      <Button onClick={run} disabled={state.status === 'running'}>
        Zkontrolovat obrázky
      </Button>
      <div className="mt-3" aria-live="polite">
        {state.status === 'running' && <LoadingState label="Kontroluji obrázky…" />}
        {state.status === 'done' && state.result.missing.length === 0 && (
          <p role="status" className="text-sm font-semibold">
            Všech {state.result.checked} obrázků je dostupných.
          </p>
        )}
        {state.status === 'done' && state.result.missing.length > 0 && (
          <div role="alert" className="text-sm">
            <p className="font-semibold text-danger">
              Chybí nebo je nedostupných {state.result.missing.length} z {state.result.checked}{' '}
              obrázků:
            </p>
            <ul className="mt-1 list-disc pl-5 font-mono text-xs">
              {state.result.missing.map((m) => (
                <li key={m.questionId}>
                  {m.questionId} — {m.image} ({m.reason})
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Panel>
  );
}

export function TestDetailPage() {
  const { testId = '' } = useParams();
  const { state, reload } = useCatalog();
  const { state: stored, reload: reloadAttempts } = useAttempts();
  const attempts =
    stored.status === 'ready'
      ? stored.attempts.filter((a) => a.testId === testId && a.status === 'in_progress')
      : [];
  const item = state.status === 'ready' ? state.items.find((i) => i.id === testId) : undefined;
  usePageTitle(item && isValid(item) ? item.test.title : 'Detail testu');

  const back = (
    <Link to="/katalog" className="text-sm font-semibold text-accent-text underline">
      ← Zpět na katalog
    </Link>
  );

  if (state.status === 'loading') {
    return (
      <PageContainer title="Detail testu">
        <LoadingState label="Načítám katalog…" />
      </PageContainer>
    );
  }
  if (state.status === 'error') {
    return (
      <PageContainer title="Detail testu">
        {back}
        <ErrorState title="Katalog nelze načíst" description={state.message} onRetry={reload} />
      </PageContainer>
    );
  }
  if (!item) {
    return (
      <PageContainer title="Test nenalezen">
        {back}
        <ErrorState title="Test s tímto identifikátorem v katalogu není" />
      </PageContainer>
    );
  }
  if (!isValid(item)) {
    return (
      <PageContainer title={`Nedostupný test: ${item.id}`}>
        {back}
        <Panel title="Diagnostika" headingLevel={2}>
          <p className="mb-2 text-sm text-muted">
            Definice testu neprošla validací, a proto není spustitelný.
          </p>
          <ul className="list-disc pl-5 text-sm">
            {item.diagnostics.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
        </Panel>
      </PageContainer>
    );
  }

  const { test } = item;
  const sections = [...test.sections].sort((a, b) => a.order - b.order);
  const startable = item.status === 'ready';
  const notStartableHint =
    upcomingReason(test) === 'unverified-metadata'
      ? 'Metadata testu nejsou ověřená, proto zatím nelze spustit.'
      : 'Test nemá otázky, a proto není spustitelný.';

  return (
    <PageContainer title={test.title}>
      {back}
      <div className="flex flex-wrap gap-2">
        {itemStatusBadge(item)}
        <SyntheticBadge id={item.id} />
      </div>

      <Panel title="Metadata" headingLevel={2}>
        <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
          <dt className="font-semibold">Období</dt>
          <dd>{test.metadata.dateLabel ?? test.metadata.date ?? UNSPECIFIED}</dd>
          <dt className="font-semibold">Varianta</dt>
          <dd>{test.metadata.variant ?? UNSPECIFIED}</dd>
          <dt className="font-semibold">Zdroj</dt>
          <dd>{test.metadata.source}</dd>
          <dt className="font-semibold">Metadata ověřena</dt>
          <dd>{test.metadata.verified ? 'Ano' : 'Ne (neověřená)'}</dd>
          <dt className="font-semibold">Počet otázek</dt>
          <dd>{countQuestions(test)}</dd>
          <dt className="font-semibold">Klíč odpovědí</dt>
          <dd>{keyStatusText(item)}</dd>
          <dt className="font-semibold">Vysvětlení</dt>
          <dd>{test.explanations ? 'K dispozici' : 'Nejsou k dispozici'}</dd>
          <dt className="font-semibold">Bodování</dt>
          <dd>
            {test.scoring ? (
              <>
                Hrubé skóre: {scoringText(test.scoring)}.
                {test.scoring.multiGroup && (
                  <> Úloha s více výběry je jedna: {multiGroupText(test.scoring)}.</>
                )}
              </>
            ) : (
              'Není definováno'
            )}
          </dd>
        </dl>
      </Panel>

      <Panel title="Oddíly" headingLevel={2}>
        {sections.length === 0 ? (
          <p className="text-sm text-muted">Test zatím neobsahuje žádné oddíly.</p>
        ) : (
          <ol className="flex flex-col gap-3">
            {sections.map((section) => (
              <li
                key={section.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3"
              >
                <div>
                  <h3 className="font-bold">{section.title}</h3>
                  <p className="text-sm text-muted">
                    {pluralQuestions(section.questions.length)} ·{' '}
                    {formatTimeLimit(section.timeLimitSeconds)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <StartButton
                    test={test}
                    mode="section"
                    section={section}
                    attempts={attempts}
                    label="Spustit oddíl"
                  />
                  <StartButton
                    test={test}
                    mode="untimed_practice"
                    section={section}
                    attempts={attempts}
                    label="Procvičovat bez limitu"
                  />
                </div>
              </li>
            ))}
          </ol>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <StartButton
            test={test}
            mode="full_test"
            attempts={attempts}
            label="Spustit celý test"
            variant="primary"
          />
          {!startable && <p className="text-sm text-muted">{notStartableHint}</p>}
          {import.meta.env.DEV && !test.metadata.verified && countQuestions(test) > 0 && (
            <Link
              to={`/dev/nahled/${test.id}`}
              className="text-sm font-semibold text-accent-text underline"
            >
              Interní náhled neověřeného testu (jen vývoj)
            </Link>
          )}
        </div>
      </Panel>

      {attempts.length > 0 && (
        <Panel title="Rozpracované pokusy" headingLevel={2}>
          <AttemptItems attempts={attempts} onChange={reloadAttempts} />
        </Panel>
      )}

      <ImageCheck item={item} />
    </PageContainer>
  );
}
