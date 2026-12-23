import { useEffect } from 'react';

const APP_NAME = 'OSP trénink';

/** Nastaví titulek dokumentu (důležité pro čtečky obrazovky při změně stránky). */
export function usePageTitle(title: string) {
  useEffect(() => {
    document.title = `${title} · ${APP_NAME}`;
  }, [title]);
}
