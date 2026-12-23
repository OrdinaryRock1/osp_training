/**
 * Znění instrukce analytického oddílu. V osmi z devíti zdrojových PDF stojí pod nadpisem
 * „INSTRUKCE PRO ANALYTICKÝ ODDÍL“; v lednu 2025 stejný text stojí bez nadpisu. Rozhodnutí
 * uživatele: shodný text na začátku analytického oddílu je instrukce oddílu i bez nadpisu
 * (nadpis se nedoplňuje). Shoda se posuzuje bez mezer, takže nezáleží na zalomení řádků.
 * Regresní test (`scio.test.ts`) ověřuje, že se konstanta shoduje s instrukcemi se nadpisem.
 */
export const ANALYTIC_INSTRUCTION_BODY =
  'Není dovoleno používat kalkulačky! Není-li uvedeno jinak, jsou všechna použitá čísla reálná a zapsaná v desítkové soustavě. Čáry, které se jeví jako přímé, považujte za přímky. Číslo umístěné u části geometrického obrazce označuje velikost této části. O velikosti neoznačených částí obrazců nelze činit žádné předpoklady. Geometrické úlohy řešte pomocí matematických znalostí, nikoli odhadem či měřením z obrázku. Obsahuje-li úloha proměnnou, je třeba pro řešení uvažovat všechny její přípustné hodnoty. Úlohy řešte v libovolném pořadí. Žádná úloha nenavazuje na výsledek předchozích úloh.';

const squash = (s: string) => s.replace(/\s+/gu, '');

/** Je text (s nadpisem nebo bez něj) instrukcí analytického oddílu? */
export function isAnalyticInstructionText(text: string): boolean {
  const t = squash(text).replace(/^INSTRUKCEPROANALYTICKÝODDÍL:?/iu, '');
  return t === squash(ANALYTIC_INSTRUCTION_BODY);
}
