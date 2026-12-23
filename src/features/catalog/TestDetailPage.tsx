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
import { countQuestions } from '../../domain/testDefinition';
import { useCatalog } from '../../hooks/useCatalog';
import { usePageTitle } from '../../hooks/usePageTitle';
import { formatTimeLimit, pluralQuestions } from '../../lib/format';
import { SyntheticBadge, itemStatusBadge, keyStatusText } from './CatalogStatus';

const START_HINT = 'Spouštění testů bude dostupné ve Fázi 3 (testovací engine).';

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
          <dd>Není definováno</dd>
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
                <Button
                  disabled
                  title={startable ? START_HINT : notStartableHint}
                  aria-label={`Spustit oddíl ${section.title}`}
                >
                  Spustit oddíl
                </Button>
              </li>
            ))}
          </ol>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button variant="primary" disabled title={START_HINT}>
            Spustit celý test
          </Button>
          <p className="text-sm text-muted">{startable ? START_HINT : notStartableHint}</p>
        </div>
      </Panel>

      <ImageCheck item={item} />
    </PageContainer>
  );
}
