/**
 * Opravy chyb ve ZDROJOVÝCH PDF. Každá je výjimka pro jeden soubor (podle SHA-256) a jednu otázku,
 * s důvodem. Obecná pravidla rozsahů („TEXT K ÚLOHÁM n AŽ m“) se kvůli nim nemění a do obrázků se
 * nic nepřepisuje: nadpis zůstane, jak je ve zdroji.
 */
export interface SourceCorrection {
  testId: string;
  pdfSha256: string;
  question: number;
  /** Otázka, jejíž společný text (nadpis i tabulky) patří i k opravované otázce. */
  sharedTextAs: number;
  reason: string;
}

export const SOURCE_CORRECTIONS: readonly SourceCorrection[] = [
  {
    testId: 'osp-2025-01-leden',
    pdfSha256: '8885afcd315e126b3af3729eb601dd4537839cf5ac6cf98034635701d8edebde',
    question: 39,
    sharedTextAs: 38,
    reason:
      'Nadpis uvádí „TEXT K ÚLOHÁM 37 AŽ 38“, ale otázka 39 se ptá na stejné lodě a bez tabulky ji nelze vyřešit.',
  },
];

/** Číslo, podle kterého se otázce přiřazují rozsahy společných textů. */
export const rangeNumber = (
  pdfSha256: string,
  question: number,
  corrections: readonly SourceCorrection[] = SOURCE_CORRECTIONS,
): number =>
  corrections.find((c) => c.pdfSha256 === pdfSha256 && c.question === question)?.sharedTextAs ??
  question;
