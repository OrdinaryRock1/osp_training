/**
 * Typy úloh, jak je vymezují skupinové instrukce v PDF. Do `test.json` se zapisují jako `topicId`
 * (příkaz `publish-types`); `topicId` nevstupuje do `contentVersion`.
 */
export const QUESTION_TYPES = {
  doplnovani: 'Doplňování do textu',
  'vztahy-slov': 'Vztahy mezi slovy',
  'synonyma-antonyma': 'Synonyma a antonyma',
  'nezapadajici-cast': 'Část, která do textu nezapadá',
  'informace-z-textu': 'Informace z textu',
  'jeden-text': 'Otázky k jednomu textu',
  // Určil uživatel pro úlohy 34–39, instrukce v PDF to neříká.
  'grafy-a-tabulky': 'Grafy a tabulky',
  'dva-texty': 'Otázky ke dvěma textům',
  'porovnavani-hodnot': 'Porovnávání hodnot',
  'dostatecnost-tvrzeni': 'Dostatečnost tvrzení',
  'slovni-ulohy': 'Slovní úlohy',
  'text-nebo-vyraz': 'Úlohy k textu nebo výrazu',
  'soubor-podminek': 'Text a soubor podmínek',
} as const;
export type QuestionTypeId = keyof typeof QUESTION_TYPES;

export const NO_TYPE_LABEL = 'Bez typu';
export const typeLabel = (id: string | null): string =>
  id === null ? NO_TYPE_LABEL : ((QUESTION_TYPES as Record<string, string>)[id] ?? id);
