import { Link, createHashRouter, useRouteError, type RouteObject } from 'react-router-dom';
import { AppLayout } from '../components/layout/AppLayout';
import { PageContainer } from '../components/layout/PageContainer';
import { Button, ErrorState } from '../components/ui';
import { CatalogPage } from '../features/catalog/CatalogPage';
import { TestDetailPage } from '../features/catalog/TestDetailPage';
import { DashboardPage } from '../features/dashboard/DashboardPage';
import { AttemptPage } from '../features/exam/AttemptPage';
import { TestPage } from '../features/exam/TestPage';
import { HistoryPage } from '../features/history/HistoryPage';
import { PracticePage } from '../features/practice/PracticePage';
import { SettingsPage } from '../features/settings/SettingsPage';

function RouteError() {
  const error = useRouteError();
  console.error(error);
  return (
    <PageContainer title="Chyba">
      <ErrorState description="Stránku se nepodařilo zobrazit." />
    </PageContainer>
  );
}

function NotFoundPage() {
  return (
    <PageContainer title="Stránka nenalezena">
      <ErrorState title="Taková stránka neexistuje" />
      <div>
        <Link to="/">
          <Button variant="primary">Zpět na Dashboard</Button>
        </Link>
      </div>
    </PageContainer>
  );
}

const devRoutes: RouteObject[] = import.meta.env.DEV
  ? [
      {
        path: 'dev/komponenty',
        lazy: async () => ({
          Component: (await import('../features/dev/ComponentGallery')).ComponentGallery,
        }),
      },
      {
        path: 'dev/nahled/:testId',
        lazy: async () => ({
          Component: (await import('../features/dev/PreviewPage')).PreviewPage,
        }),
      },
    ]
  : [];

export const routes: RouteObject[] = [
  {
    path: '/',
    element: <AppLayout />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <DashboardPage /> },
      { path: 'katalog', element: <CatalogPage /> },
      { path: 'katalog/:testId', element: <TestDetailPage /> },
      { path: 'test', element: <TestPage /> },
      { path: 'pokus/:attemptId', element: <AttemptPage /> },
      { path: 'vysledky', element: <HistoryPage /> },
      { path: 'procvicovani', element: <PracticePage /> },
      { path: 'nastaveni', element: <SettingsPage /> },
      ...devRoutes,
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

// Hash router: funguje na statickém hostingu v kořeni i podadresáři bez serverových rewrite pravidel.
export const createAppRouter = () => createHashRouter(routes);
