import type { OptionLabel } from '../../../src/domain/testDefinition';
import { buildPdf, type PdfLine } from './pdfWriter';

/** Vstup pro syntetické PDF: jasně smyšlený obsah, kde jsou „správné“ možnosti tučně. */
export interface SyntheticQuestion {
  stem: string[];
  options: Array<{ label: OptionLabel; text: string }>;
  /** Které možnosti se mají vysázet tučně. */
  bold: OptionLabel[];
}
export interface SyntheticSection {
  title: string;
  questions: SyntheticQuestion[];
}

export function buildSyntheticPdf(sections: SyntheticSection[]): Buffer {
  const lines: PdfLine[] = [];
  for (const section of sections) {
    lines.push({ text: `SECTION: ${section.title}` });
    section.questions.forEach((question, index) => {
      question.stem.forEach((text, i) => {
        lines.push({ text: i === 0 ? `Q${index + 1}. ${text}` : text });
      });
      for (const option of question.options) {
        const text = `${option.label}) ${option.text}`;
        lines.push({ text, runs: [{ text, bold: question.bold.includes(option.label) }] });
      }
    });
  }
  return buildPdf(lines);
}

/** Výchozí demonstrační vstup. Veškerý text je zjevně smyšlený a nemá nic společného se SCIO. */
export function syntheticDemoSections(): SyntheticSection[] {
  const q = (n: number, bold: OptionLabel[]): SyntheticQuestion => ({
    stem: [`SYNTHETIC QUESTION ${n}: this text is fake and only exercises the importer.`],
    options: [
      { label: 'A', text: `fake option alpha ${n}` },
      { label: 'B', text: `fake option beta ${n}` },
      { label: 'C', text: `fake option gamma ${n}` },
    ],
    bold,
  });
  return [
    { title: 'SYNTHETIC SECTION ONE', questions: [q(1, ['A']), q(2, ['C'])] },
    { title: 'SYNTHETIC SECTION TWO', questions: [q(1, ['B'])] },
  ];
}
