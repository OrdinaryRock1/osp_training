import { useCallback, useState } from 'react';
import { useParams } from 'react-router-dom';
import { PageContainer } from '../../components/layout/PageContainer';
import { ErrorState, LoadingState } from '../../components/ui';
import {
  emptyResponse,
  snapshotQuestions,
  withAnswer,
  type QuestionResponse,
} from '../../domain/attempt';
import { isValid, questionImageUrl, type ValidCatalogItem } from '../../domain/catalogItem';
import { useCatalog } from '../../hooks/useCatalog';
import { usePageTitle } from '../../hooks/usePageTitle';
import { QuestionView } from '../exam/QuestionView';

/**
 * Interní náhled testu bez ohledu na `metadata.verified`. Jen ve vývojovém režimu (viz router);
 * nic neukládá a neměří čas, takže nemůže vzniknout pokus nad neověřeným testem.
 */
export function PreviewPage() {
  const { testId = '' } = useParams();
  const { state } = useCatalog();
  usePageTitle('Interní náhled');
  if (state.status === 'loading') return <LoadingState label="Načítám test…" />;
  const item = state.status === 'ready' ? state.items.find((i) => i.id === testId) : undefined;
  if (!item || !isValid(item))
    return (
      <PageContainer title="Interní náhled">
        <ErrorState title="Test nejde zobrazit" />
      </PageContainer>
    );
  return <Preview key={item.id} item={item} />;
}

function Preview({ item }: { item: ValidCatalogItem }) {
  const sections = [...item.test.sections]
    .sort((a, b) => a.order - b.order)
    .filter((s) => s.questions.length > 0);
  const [sectionId, setSectionId] = useState(sections[0]?.id);
  const [responses, setResponses] = useState<ReadonlyMap<string, QuestionResponse>>(new Map());
  const imageUrl = useCallback((id: string) => questionImageUrl(item, id) ?? '', [item]);
  const section = sections.find((s) => s.id === sectionId);
  const change = (id: string, update: (r: QuestionResponse) => QuestionResponse) =>
    setResponses((all) =>
      new Map(all).set(id, update(all.get(id) ?? emptyResponse('nahled', sectionId!, id))),
    );
  return (
    <div data-marker="dev-only-preview">
      <div className="sticky top-0 z-20 border-y-4 border-dashed border-warning-fg bg-warning-bg px-4 py-3 text-warning-fg sm:px-6">
        <h1 className="text-lg font-bold">
          INTERNÍ NÁHLED: {item.test.metadata.verified ? 'ověřený' : 'NEOVĚŘENÝ'} test
        </h1>
        <p className="text-sm">
          {item.test.title}. Jen pro vývoj: bez časomíry, odpovědi se neukládají.
        </p>
        <label className="mt-2 flex items-center gap-2 text-sm font-semibold">
          Oddíl
          <select
            value={sectionId}
            onChange={(event) => setSectionId(event.target.value)}
            className="min-h-9 rounded-lg border border-warning-fg bg-surface px-2 text-fg"
          >
            {sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
        </label>
      </div>
      {section ? (
        <QuestionView
          key={section.id}
          questions={snapshotQuestions(section)}
          responses={responses}
          imageUrl={imageUrl}
          imageAlt={(q) => `Zadání úlohy ${q.number}, ${item.test.title}`}
          onAnswer={(id, group, label) => change(id, (r) => withAnswer(r, group, label, 0))}
          onClear={(id) => change(id, (r) => ({ ...r, answers: {} }))}
          onToggleMark={(id) => change(id, (r) => ({ ...r, markedForReview: !r.markedForReview }))}
        />
      ) : (
        <ErrorState title="Test nemá otázky" />
      )}
    </div>
  );
}
