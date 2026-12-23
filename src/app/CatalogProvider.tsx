import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { CatalogLoadError, loadCatalog, resolveCatalogUrl } from '../data/catalog/loadCatalog';
import type { CatalogItem } from '../domain/catalogItem';
import { CatalogContext, type CatalogState } from './catalog-context';

const defaultLoad = () => loadCatalog({ catalogUrl: resolveCatalogUrl() });

export function CatalogProvider({
  children,
  load = defaultLoad,
}: {
  children: ReactNode;
  /** Vyměnitelný načítač (testy). Musí mít stabilní identitu, jinak se načítá znovu. */
  load?: () => Promise<CatalogItem[]>;
}) {
  const [state, setState] = useState<CatalogState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    load().then(
      (items) => {
        if (!cancelled) setState({ status: 'ready', items });
      },
      (error: unknown) => {
        if (cancelled) return;
        if (error instanceof CatalogLoadError) {
          setState({ status: 'error', message: error.message, details: error.details });
        } else {
          setState({
            status: 'error',
            message: 'Katalog se nepodařilo načíst.',
            details: [error instanceof Error ? error.message : String(error)],
          });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [load, attempt]);

  const reload = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((n) => n + 1);
  }, []);
  const value = useMemo(() => ({ state, reload }), [state, reload]);
  return <CatalogContext.Provider value={value}>{children}</CatalogContext.Provider>;
}
