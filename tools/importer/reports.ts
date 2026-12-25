import type {
  AnswerKeyDraft,
  ContentConfirmations,
  KeyConfirmations,
} from '../../src/domain/answerKey';
import type { CleanDocument, CleanQuestion } from './ir';
import { escapeHtml } from './render';

const STYLE = `<style>
  body { font: 15px/1.4 system-ui, sans-serif; margin: 24px; color: #111; }
  .banner { background: #fff4d6; border: 1px solid #c9a227; padding: 10px 14px; margin-bottom: 18px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #bbb; padding: 8px; vertical-align: top; text-align: left; }
  img { max-width: 560px; height: auto; border: 1px solid #ddd; }
  code { background: #eee; padding: 1px 4px; }
</style>`;

/**
 * Kontrola OBSAHU: čistý obraz vedle extrahovaného textu. Záměrně neobsahuje žádný údaj
 * o klíči (kandidáty, signály ani tučné písmo), takže ji lze projít bez spoilerů.
 */
export function contentReviewHtml(doc: CleanDocument): string {
  const rows = doc.questions
    .map((q) => {
      const text = [
        ...q.stem.map((p) => `<p>${escapeHtml(p)}</p>`),
        `<ul>${q.options.map((o) => `<li><b>${escapeHtml(o.label)}</b> ${escapeHtml(o.text)}</li>`).join('')}</ul>`,
      ].join('');
      return `<tr><td><code>${escapeHtml(q.id)}</code></td><td><img src="../questions/${escapeHtml(q.id)}.png" alt="Vykreslená otázka ${escapeHtml(q.id)}"></td><td>${text}</td></tr>`;
    })
    .join('\n');
  return `<!doctype html><html lang="cs"><head><meta charset="utf-8"><title>Kontrola obsahu – ${escapeHtml(doc.testId)}</title>${STYLE}</head><body>
<div class="banner"><strong>Lokální kontrolní sestava – nepublikovat.</strong><br>
<strong>Co tato kontrola ověřuje:</strong> že vykreslený obraz odpovídá rekonstruovanému textu (chyby vykreslení).<br>
<strong>Co NEověřuje:</strong> věrnost extrakce vůči zdrojovému PDF (chybně přečtený text, chybějící tabulky, vzorce). K tomu je nutné porovnat se zdrojem, a <em>zdrojové PDF má správné odpovědi tučně</em>, takže takové porovnání prozradí klíč. Bezpečné porovnání (maskování tučného písma) přibude ve Fázi 2b.<br>
Potvrďte každou otázku v <code>content-confirmations.json</code> teprve poté, co jste obsah zkontrolovali způsobem, který vám vyhovuje.</div>
<h1>Kontrola obsahu: ${escapeHtml(doc.testId)}</h1>
<table><thead><tr><th>Otázka</th><th>Čistý obraz</th><th>Extrahovaný text</th></tr></thead><tbody>
${rows}
</tbody></table></body></html>`;
}

/** Jeden řádek na odpověď: otázka, nebo u otázky se skupinami každá skupina zvlášť. */
const slotsOf = (q: CleanQuestion): Array<{ questionId: string; groupId?: string }> =>
  q.groups?.map((g) => ({ questionId: q.id, groupId: g.id })) ?? [{ questionId: q.id }];

const candidateFor = (draft: AnswerKeyDraft, slot: { questionId: string; groupId?: string }) =>
  draft.candidates.find((c) => c.questionId === slot.questionId && c.groupId === slot.groupId);

/**
 * Kontrola KLÍČE: kandidáti a nejistoty. Prozrazuje odpovědi, proto je to samostatná
 * sestava; lze ji projít až po absolvování testu.
 */
export function keyReviewHtml(doc: CleanDocument, draft: AnswerKeyDraft): string {
  const rows = doc.questions
    .flatMap(slotsOf)
    .map((slot) => {
      const c = candidateFor(draft, slot);
      const name = escapeHtml([slot.questionId, slot.groupId].filter(Boolean).join(' / '));
      if (!c) return `<tr><td><code>${name}</code></td><td colspan="4">Bez kandidáta</td></tr>`;
      return `<tr><td><code>${name}</code></td><td>${escapeHtml(c.state === 'candidate' ? 'kandidát' : 'NEJISTÉ')}</td><td>${escapeHtml(c.candidate ?? '—')}</td><td>${escapeHtml(c.boldOptions.join(', ') || '—')}</td><td>${escapeHtml(c.signals.join(', ') || '—')}${c.note ? `<br>${escapeHtml(c.note)}` : ''}</td></tr>`;
    })
    .join('\n');
  return `<!doctype html><html lang="cs"><head><meta charset="utf-8"><title>Kontrola klíče – ${escapeHtml(doc.testId)}</title>${STYLE}</head><body>
<div class="banner"><strong>POZOR: prozrazuje správné odpovědi.</strong> Lokální kontrolní sestava – nepublikovat. Kandidát je jen návrh z tučného písma; každou otázku potvrďte nebo opravte v <code>key-confirmations.json</code>.</div>
<h1>Kontrola klíče: ${escapeHtml(doc.testId)}</h1>
<table><thead><tr><th>Otázka</th><th>Stav</th><th>Kandidát</th><th>Tučné možnosti</th><th>Signály / poznámka</th></tr></thead><tbody>
${rows}
</tbody></table></body></html>`;
}

/**
 * Šablona potvrzení obsahu. `TODO` záměrně nevyhovuje schématu, takže nevyplněnou šablonu
 * nelze publikovat omylem.
 */
export function contentConfirmationsTemplate(doc: CleanDocument) {
  return {
    schemaVersion: 1,
    testId: doc.testId,
    _instructions: 'Změňte každé "TODO" na "confirmed" (nebo "needs_fix"). Smažte toto pole.',
    items: doc.questions.map((q) => ({ questionId: q.id, decision: 'TODO' })),
  };
}

export function keyConfirmationsTemplate(doc: CleanDocument, draft: AnswerKeyDraft) {
  return {
    schemaVersion: 1,
    testId: doc.testId,
    _instructions:
      'U každé otázky změňte "TODO" na "confirmed" (odpověď = kandidát) nebo "corrected" (a vyplňte "answer"). Smažte toto pole.',
    items: doc.questions.flatMap(slotsOf).map((slot) => ({
      ...slot,
      decision: 'TODO',
      answer: candidateFor(draft, slot)?.candidate ?? null,
    })),
  };
}

export type { ContentConfirmations, KeyConfirmations };
