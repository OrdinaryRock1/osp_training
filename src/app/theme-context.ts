import { createContext } from 'react';
import type { ResolvedTheme, ThemePreference } from '../lib/theme';

export interface ThemeContextValue {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  setPreference: (preference: ThemePreference) => void;
  /** Volbu se nepodařilo uložit nebo načíst (zobrazuje se v Nastavení). */
  saveError: string | null;
}

export const ThemeContext = createContext<ThemeContextValue | null>(null);
