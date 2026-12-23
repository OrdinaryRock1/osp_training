import type { AnswerKeyDraft } from '../../src/domain/answerKey';
import type { OptionLabel } from '../../src/domain/testDefinition';
import type { CleanDocument } from './ir';
import type { ExtractedItem, Extraction } from './extract';

/**
 * Rekonstrukce z extrakce do čisté reprezentace a draftu klíče.
 *
 * `reconstructSimple` rozumí POUZE jednoduchému syntetickému rozvržení (řádky `SECTION: …`,
 * `Q<n>. …`, `A) …`). Skutečné SCIO PDF vyžaduje vlastní rekonstruktor (Fáze 2b); rozhraní
 * `Reconstruction` zůstává stejné.
 */
export interface Reconstruction {
  document: CleanDocument;
  draft: AnswerKeyDraft;
  /**
   * Nezpracované nebo problematické části obsahu. Nic se nedoplňuje tiše.
   * NIKDY neobsahují informace o klíči (tučné možnosti, kandidáty, nejistoty klíče).
   */
  warnings: Array<{ questionId: string | null; message: string }>;
}

interface Line {
  page: number;
  y: number;
  text: string;
  chars: number;
  boldChars: number;
  boldSignals: Set<string>;
}

function groupLines(extraction: Extraction): Line[] {
  const lines: Line[] = [];
  for (const page of extraction.pages) {
    let current: { y: number; items: ExtractedItem[] } | null = null;
    const flush = () => {
      if (!current) return;
      const items = [...current.items].sort((a, b) => a.x - b.x);
      const text = items
        .map((i) => i.text)
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
      let chars = 0;
      let boldChars = 0;
      const boldSignals = new Set<string>();
      for (const item of items) {
        const n = item.text.replace(/\s/g, '').length;
        chars += n;
        if (item.boldSignals.length) {
          boldChars += n;
          item.boldSignals.forEach((s) => boldSignals.add(s));
        }
      }
      if (text) lines.push({ page: page.page, y: current.y, text, chars, boldChars, boldSignals });
      current = null;
    };
    for (const item of page.items) {
      if (current && Math.abs(item.y - current.y) < 2) current.items.push(item);
      else {
        flush();
        current = { y: item.y, items: [item] };
      }
    }
    flush();
  }
  return lines;
}

interface DraftOption {
  label: OptionLabel;
  text: string[];
  chars: number;
  boldChars: number;
  signals: Set<string>;
}
interface DraftQuestion {
  id: string;
  sectionId: string;
  order: number;
  stem: string[];
  stemBold: boolean;
  options: DraftOption[];
}

export function reconstructSimple(
  extraction: Extraction,
  testId: string,
  now: Date = new Date(),
): Reconstruction {
  const warnings: Reconstruction['warnings'] = [];
  const sections: CleanDocument['sections'] = [];
  const questions: DraftQuestion[] = [];
  let section: (typeof sections)[number] | null = null;
  let question: DraftQuestion | null = null;
  let option: DraftOption | null = null;

  for (const line of groupLines(extraction)) {
    const sectionMatch = /^SECTION:\s*(.+)$/.exec(line.text);
    const questionMatch = /^Q(\d+)\.\s*(.*)$/.exec(line.text);
    const optionMatch = /^([A-E])\)\s*(.*)$/.exec(line.text);

    if (sectionMatch) {
      const order = sections.length + 1;
      section = { id: `section-${order}`, title: sectionMatch[1]!.trim(), order };
      sections.push(section);
      question = null;
      option = null;
    } else if (questionMatch && section) {
      const number = Number(questionMatch[1]);
      question = {
        id: `${section.id}-q${number}`,
        sectionId: section.id,
        order: number,
        stem: questionMatch[2] ? [questionMatch[2].trim()] : [],
        stemBold: line.boldChars > 0,
        options: [],
      };
      questions.push(question);
      option = null;
    } else if (optionMatch && question) {
      option = {
        label: optionMatch[1] as OptionLabel,
        text: optionMatch[2] ? [optionMatch[2].trim()] : [],
        chars: line.chars,
        boldChars: line.boldChars,
        signals: new Set(line.boldSignals),
      };
      question.options.push(option);
    } else if (option) {
      option.text.push(line.text);
      option.chars += line.chars;
      option.boldChars += line.boldChars;
      line.boldSignals.forEach((s) => option!.signals.add(s));
    } else if (question) {
      question.stem.push(line.text);
      if (line.boldChars > 0) question.stemBold = true;
    } else {
      warnings.push({
        questionId: null,
        message: `Řádek mimo otázku nebyl zpracován: „${line.text}“ (strana ${line.page}).`,
      });
    }
  }

  const document: CleanDocument = { schemaVersion: 1, testId, sections, questions: [] };
  const candidates: AnswerKeyDraft['candidates'] = [];

  for (const q of questions) {
    if (q.stem.length === 0) {
      warnings.push({ questionId: q.id, message: 'Otázka nemá žádný text zadání.' });
      q.stem.push('[ZADÁNÍ CHYBÍ – doplnit ručně]');
    }
    if (q.options.length < 2) {
      warnings.push({ questionId: q.id, message: `Otázka má jen ${q.options.length} možností.` });
    }
    if (q.stemBold) {
      warnings.push({
        questionId: q.id,
        message:
          'Zadání obsahuje tučné písmo (možné zdůraznění). V čisté reprezentaci se nezachovává.',
      });
    }
    // Bez čisté reprezentace s alespoň dvěma možnostmi otázku do IR nezahrnujeme (schéma by ji odmítlo);
    // zůstane jen varování, aby bylo vidět, že chybí.
    if (q.options.length >= 2) {
      document.questions.push({
        id: q.id,
        sectionId: q.sectionId,
        order: q.order,
        stem: q.stem,
        options: q.options.map((o) => ({ label: o.label, text: o.text.join(' ') })),
      });
    }

    const bold = q.options.filter((o) => o.chars > 0 && o.boldChars / o.chars >= 0.5);
    const mixed = q.options.filter((o) => o.boldChars > 0 && o.boldChars / o.chars < 0.5);
    const boldLabels = bold.map((o) => o.label);
    const signals = [...new Set(bold.flatMap((o) => [...o.signals]))].sort();
    const notes: string[] = [];
    if (mixed.length)
      notes.push(`Částečně tučné písmo u možností: ${mixed.map((o) => o.label).join(', ')}.`);
    if (boldLabels.length === 0) notes.push('Žádná možnost není tučně.');
    if (boldLabels.length > 1) notes.push(`Více tučných možností: ${boldLabels.join(', ')}.`);

    if (boldLabels.length === 1 && mixed.length === 0) {
      candidates.push({
        questionId: q.id,
        state: 'candidate',
        candidate: boldLabels[0]!,
        boldOptions: boldLabels,
        signals,
        note: null,
      });
    } else {
      candidates.push({
        questionId: q.id,
        state: 'uncertain',
        candidate: null,
        boldOptions: boldLabels,
        signals,
        note: notes.join(' '),
      });
      // Podrobnosti o nejistotě klíče patří jen do draftu (`note`), nikdy do `warnings`:
      // varování se zobrazují už při kontrole obsahu a nesmí prozradit nic o odpovědích.
    }
  }

  const draft: AnswerKeyDraft = {
    schemaVersion: 1,
    testId,
    generatedAt: now.toISOString(),
    candidates: candidates.filter((c) => document.questions.some((q) => q.id === c.questionId)),
  };
  return { document, draft, warnings };
}
