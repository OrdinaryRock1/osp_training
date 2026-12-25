import { z } from 'zod';
import type {
  CleanGroup,
  ContextBlock,
  Paragraph,
  ParsedQuestion,
  ReviewReason,
  Structure,
} from './structure';

/**
 * Výstupy analýzy SCIO PDF. Rozdělení je záměrné:
 *  - ČISTÁ část (`ScioClean`): otázky, možnosti a kontext. Nemá žádné pole o tučnosti, rámečku
 *    ani odpovědi (přísné schéma by takové pole odmítlo).
 *  - DRAFT klíče (`ScioDraft`): kandidáti odpovědí. Je to SPOILER, ukládá se do samostatného
 *    souboru a nikdy se nepublikuje.
 *
 * Datový model skupin možností (`groups`) je NÁVRH z analýzy PDF (viz docs/PDF_ANALYSIS.md),
 * zatím není součástí schválených schémat v `src/domain`.
 */

// ---------- čistá část ----------

const inlineSchema = z.strictObject({
  text: z.string().min(1),
  strong: z.literal(true).optional(),
  underline: z.literal(true).optional(),
  italic: z.literal(true).optional(),
});
const paragraphSchema = z.array(inlineSchema).min(1);

export const scioCleanQuestionSchema = z.strictObject({
  id: z.string().regex(/^q-\d{2,3}$/),
  number: z.number().int().positive(),
  page: z.number().int().positive(),
  status: z.enum(['reconstructed', 'manual']),
  /** Důvody ruční kontroly (u `reconstructed` jen informativní). */
  reasons: z.array(z.string()),
  contextIds: z.array(z.string()),
  /** U `manual` je obsah `null`: nic se nerekonstruuje napůl. */
  content: z
    .strictObject({
      stem: z.array(paragraphSchema).min(1),
      groups: z
        .array(
          z.strictObject({
            id: z.string(),
            heading: paragraphSchema.nullable(),
            options: z
              .array(
                z.strictObject({ label: z.string().regex(/^[A-H]$/), text: z.string().min(1) }),
              )
              .min(2),
          }),
        )
        .min(1),
    })
    .nullable(),
});

export const scioCleanContextSchema = z.strictObject({
  id: z.string(),
  kind: z.enum(['instruction', 'stimulus', 'text', 'boundary', 'page-text']),
  page: z.number().int().positive(),
  appliesTo: z.array(z.number().int().positive()),
  appliesToSource: z.enum(['explicit-range', 'sequence', 'inferred']),
  status: z.enum(['reconstructed', 'manual']),
  reasons: z.array(z.string()),
  paragraphs: z.array(paragraphSchema).nullable(),
  /** Dosah instrukce: oddíl, nebo skupina (jinak `null`). */
  scope: z.enum(['section', 'group']).nullable(),
  /** `column-headings` = nadpisy sloupců „vlevo“ / „vpravo“ porovnávacích úloh. */
  role: z.enum(['column-headings']).nullable(),
});

export const scioCleanSchema = z.strictObject({
  schemaVersion: z.literal(1),
  testId: z.string(),
  source: z.strictObject({ fileName: z.string(), sha256: z.string(), pages: z.number() }),
  sections: z.array(
    z.strictObject({
      code: z.string().nullable(),
      name: z.string().nullable(),
      pages: z.array(z.number()),
      questionNumbers: z.array(z.number()),
    }),
  ),
  contexts: z.array(scioCleanContextSchema),
  questions: z.array(scioCleanQuestionSchema),
});
export type ScioClean = z.output<typeof scioCleanSchema>;
export type ScioCleanQuestion = z.output<typeof scioCleanQuestionSchema>;
export type ScioCleanContext = z.output<typeof scioCleanContextSchema>;

/** Důvody, které znemožňují automatickou rekonstrukci (vše kromě informativních). */
const INFORMATIVE: ReadonlySet<ReviewReason> = new Set([
  'two-option-groups',
  'instruction-scope-uncertain',
]);
export const isBlocking = (reason: ReviewReason): boolean => !INFORMATIVE.has(reason);

const qId = (n: number) => `q-${String(n).padStart(2, '0')}`;

function cleanGroups(groups: CleanGroup[]) {
  return groups.map((g, i) => ({
    id: `g${i + 1}`,
    heading: g.heading,
    options: g.options.map((o) => ({ label: o.label, text: o.text })),
  }));
}

function toCleanQuestion(
  q: ParsedQuestion,
  contextReasons: Map<string, ReviewReason[]>,
): ScioCleanQuestion {
  const reasons = new Set<ReviewReason>(q.reasons);
  for (const id of q.contextIds) for (const r of contextReasons.get(id) ?? []) reasons.add(r);
  // Stav otázky určují jen její vlastní důvody; kontext s grafem nebo tabulkou se vyřezává zvlášť.
  const blocking = q.ownReasons.some(isBlocking);
  const hasContent = q.clean.stem.length > 0 && q.clean.groups.length > 0;
  return {
    id: qId(q.number),
    number: q.number,
    page: q.page,
    status: blocking || !hasContent ? 'manual' : 'reconstructed',
    reasons: [...reasons].sort(),
    contextIds: q.contextIds,
    content:
      blocking || !hasContent ? null : { stem: q.clean.stem, groups: cleanGroups(q.clean.groups) },
  };
}

export function buildClean(
  structure: Structure,
  source: { fileName: string; sha256: string; pages: number },
  testId: string,
): ScioClean {
  const contextReasons = new Map(structure.contexts.map((c) => [c.id, c.reasons]));
  const contexts: ScioCleanContext[] = structure.contexts.map((c) => {
    const manual = c.reasons.some(isBlocking);
    return {
      id: c.id,
      kind: c.kind,
      page: c.page,
      appliesTo: c.appliesTo,
      appliesToSource: c.appliesToSource,
      status: manual ? 'manual' : 'reconstructed',
      reasons: c.reasons,
      paragraphs: manual ? null : c.paragraphs,
      scope: c.scope ?? null,
      role: c.role ?? null,
    };
  });
  const sections = new Map<
    string,
    { code: string | null; name: string | null; pages: number[]; questionNumbers: number[] }
  >();
  for (const p of structure.pages) {
    if (p.kind !== 'test') continue;
    const key = `${p.sectionCode}|${p.sectionName}`;
    const entry = sections.get(key) ?? {
      code: p.sectionCode,
      name: p.sectionName,
      pages: [],
      questionNumbers: [],
    };
    entry.pages.push(p.page);
    entry.questionNumbers.push(...p.questionNumbers);
    sections.set(key, entry);
  }
  return scioCleanSchema.parse({
    schemaVersion: 1,
    testId,
    source,
    sections: [...sections.values()],
    contexts,
    questions: structure.questions.map((q) => toCleanQuestion(q, contextReasons)),
  });
}

// ---------- draft klíče (SPOILER) ----------

export type DraftNote =
  'no-mark' | 'multiple-marks' | 'mixed-bold' | 'frame-unclear' | 'group-structure-uncertain';

export const scioDraftSchema = z.strictObject({
  schemaVersion: z.literal(1),
  /** Návrh modelu: každá otázka má 1–2 skupiny možností, klíč má jednu odpověď na skupinu. */
  model: z.literal('proposal-option-groups'),
  testId: z.string(),
  source: z.strictObject({ fileName: z.string(), sha256: z.string() }),
  generatedAt: z.string(),
  warning: z.string(),
  questions: z.array(
    z.strictObject({
      id: z.string(),
      number: z.number().int().positive(),
      /** Stav rekonstrukce otázky (kandidát u `manual` otázky je pořád jen kandidát). */
      contentStatus: z.enum(['reconstructed', 'manual']),
      groups: z.array(
        z.strictObject({
          id: z.string(),
          labels: z.array(z.string()),
          state: z.enum(['candidate', 'uncertain']),
          candidate: z.string().nullable(),
          marks: z.array(
            z.strictObject({ label: z.string(), signals: z.array(z.enum(['bold', 'frame'])) }),
          ),
          note: z.string().nullable(),
        }),
      ),
    }),
  ),
});
export type ScioDraft = z.output<typeof scioDraftSchema>;

const NOTE_TEXT: Record<DraftNote, string> = {
  'no-mark': 'Ve skupině není žádná označená možnost.',
  'multiple-marks': 'Ve skupině je označeno více možností.',
  'mixed-bold': 'Některá možnost je jen částečně tučná.',
  'frame-unclear': 'Rámeček neuzavírá právě jednu možnost.',
  'group-structure-uncertain': 'Skupiny možností se nepodařilo spolehlivě rozpoznat.',
};

export function buildDraft(
  structure: Structure,
  source: { fileName: string; sha256: string },
  testId: string,
  now: Date,
): ScioDraft {
  const questions = structure.questions.map((q) => {
    const structureOk =
      !q.reasons.includes('option-labels-unexpected') && q.signals.groups.length > 0;
    const groups = q.signals.groups.map((g, i) => {
      const marks = g
        .map((o) => ({
          label: o.label,
          signals: [
            ...(o.bold === 'all' ? (['bold'] as const) : []),
            ...(o.framed ? (['frame'] as const) : []),
          ],
        }))
        .filter((m) => m.signals.length > 0);
      // Úplný rámeček kolem jediné možnosti je označení sám o sobě; to, že je táž možnost jen zčásti
      // tučná (např. bez matematických znaků), mu neodporuje. Tučné písmo jinde ano.
      const framed = g.filter((o) => o.framed);
      const frameDecides =
        framed.length === 1 &&
        !g.some((o) => o.frameUnclear) &&
        g.every((o) => o === framed[0] || o.bold === 'none');
      const mixed = !frameDecides && g.some((o) => o.bold === 'mixed');
      let note: DraftNote | null = null;
      if (!structureOk) note = 'group-structure-uncertain';
      else if (mixed) note = 'mixed-bold';
      else if (g.some((o) => o.frameUnclear)) note = 'frame-unclear';
      else if (marks.length === 0) note = 'no-mark';
      else if (marks.length > 1) note = 'multiple-marks';
      const candidate = note === null ? marks[0]!.label : null;
      return {
        id: `g${i + 1}`,
        labels: g.map((o) => o.label),
        state: candidate ? ('candidate' as const) : ('uncertain' as const),
        candidate,
        marks,
        note: note ? NOTE_TEXT[note] : null,
      };
    });
    return { id: qId(q.number), number: q.number, contentStatus: 'reconstructed' as const, groups };
  });
  return scioDraftSchema.parse({
    schemaVersion: 1,
    model: 'proposal-option-groups',
    testId,
    source,
    generatedAt: now.toISOString(),
    warning:
      'SPOILER: obsahuje kandidáty správných odpovědí. Kandidát je jen návrh z tučného písma nebo rámečku a NENÍ ověřený. Nepublikovat, nezobrazovat v aplikaci.',
    questions,
  });
}

/** Doplní stav rekonstrukce z čisté části (draft ho potřebuje jen pro přehled). */
export function withContentStatus(draft: ScioDraft, clean: ScioClean): ScioDraft {
  const status = new Map(clean.questions.map((q) => [q.id, q.status]));
  return {
    ...draft,
    questions: draft.questions.map((q) => ({ ...q, contentStatus: status.get(q.id) ?? 'manual' })),
  };
}

// ---------- vykreslení HTML ----------

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Mezera mezi tisíci („1 100“) se na konci řádku nesmí zalomit. Mění se jen při vykreslení, text
 * v `ir.json` zůstává. Vlastní prvek by v možnosti vypadal jako označení odpovědi.
 */
export const keepThousands = (text: string): string =>
  text.replace(/(?<![\d,.])\d{1,3}(?: \d{3})+(?![\d])/g, (n) => n.replace(/ /g, '\u00a0'));

export function inlineHtml(paragraph: Paragraph): string {
  return paragraph
    .map((part) => {
      let html = escapeHtml(keepThousands(part.text));
      if (part.underline) html = `<u>${html}</u>`;
      if (part.italic) html = `<i>${html}</i>`;
      if (part.strong) html = `<strong>${html}</strong>`;
      return html;
    })
    .join('');
}

const QUESTION_CSS = `
  html, body { margin: 0; background: #fff; }
  body { font: 400 18px/1.45 Arial, Helvetica, sans-serif; color: #111; }
  #question { box-sizing: border-box; width: 760px; padding: 28px 32px; background: #fff; }
  .stem, .heading { margin: 0 0 12px; }
  .stem strong, .heading strong { font-weight: 700; }
  u { text-decoration: underline; }
  ul.options { list-style: none; margin: 14px 0 0; padding: 0; }
  .group + .group { margin-top: 14px; }
  .option { display: flex; gap: 14px; margin: 0 0 8px; }
  .option, .option * { font-weight: 400; font-style: normal; text-decoration: none; }
  .label { flex: none; width: 1.6em; }
`;

/**
 * HTML jedné rekonstruované otázky. Všechny možnosti mají shodnou třídu a váhu 400;
 * zvýraznění (tučné, podtržené) smí mít jen zadání a nadpisy skupin, a to jen to, které je
 * součástí obsahu (např. „nejméně“), nikdy ne označení správné odpovědi.
 */
export function questionHtml(content: NonNullable<ScioCleanQuestion['content']>): string {
  const stem = content.stem.map((p) => `<p class="stem">${inlineHtml(p)}</p>`).join('\n');
  const groups = content.groups
    .map((g) => {
      const heading = g.heading ? `<p class="heading">${inlineHtml(g.heading)}</p>` : '';
      const options = g.options
        .map(
          (o) =>
            `<li class="option"><span class="label">${escapeHtml(o.label)}</span><span class="text">${escapeHtml(o.text)}</span></li>`,
        )
        .join('\n');
      return `<div class="group">${heading}<ul class="options">\n${options}\n</ul></div>`;
    })
    .join('\n');
  return `<!doctype html><html lang="cs"><head><meta charset="utf-8"><style>${QUESTION_CSS}</style></head><body>
<div id="question">
${stem}
${groups}
</div></body></html>`;
}

/* ------------------------------------------------------------------ */
/* Složený obrázek otázky pro test (kontexty + zadání + možnosti)      */
/* ------------------------------------------------------------------ */

export interface RenderOption {
  label: string;
  /** Důvěryhodný HTML fragment (text escapovaný, případně MathML z ručního přepisu). */
  html: string;
}
export interface RenderGroup {
  id: string;
  heading: string | null;
  options: RenderOption[];
}

const COMPOSED_CSS = `
  .context { margin: 0 0 16px; padding: 0 0 14px; border-bottom: 1px solid #bbb; font-size: 16px; }
  .context p { margin: 0 0 10px; }
  .block { margin: 0 0 12px; }
  .block.indent { margin-left: 28px; }
  .block.center { text-align: center; }
  figure.figure { margin: 0 0 12px; }
  figure.figure img { display: block; max-width: 100%; height: auto; }
  img.crop { image-rendering: auto; }
  .option .text img.crop { display: block; }
  /* Víceřádkové výřezy potřebují mezi možnostmi víc místa než mezi vlastními řádky. */
  .option:has(img.crop) { align-items: center; margin-bottom: 18px; }
  /* Proměnné a názvy v kurzívě se sází patkovým písmem jako ve zdroji (ne šikmá bezpatková). */
  i, em { font-family: 'Times New Roman', Times, serif; font-size: 1.08em; }
  math { font-size: 1.1em; }
  .option math { font-size: 1.1em; }
  .option .text > div + div { margin-top: 4px; }
  .block.cols { display: flex; justify-content: space-between; margin: 0 auto 4px; font-size: 16px; }
  /* Kurzíva proměnných je obsah (ne označení odpovědi); musí přebít obecné pravidlo pro možnosti. */
  .option i { font-style: italic; }
`;

/** HTML otázky tak, jak se vykreslí do obrázku: sdílené kontexty, zadání a všechny skupiny možností. */
export function composeQuestionHtml(parts: {
  contexts: Array<{ id: string; html: string }>;
  stem: string[];
  groups: RenderGroup[];
}): string {
  const contexts = parts.contexts
    .map((c) =>
      c.html === ''
        ? `<div class="context" data-ctx="${escapeHtml(c.id)}" hidden></div>`
        : `<div class="context" data-ctx="${escapeHtml(c.id)}">${c.html}</div>`,
    )
    .join('\n');
  const groups = parts.groups
    .map((g) => {
      const heading = g.heading
        ? `<p class="heading" data-heading="${escapeHtml(g.id)}">${g.heading}</p>`
        : '';
      const options = g.options
        .map(
          (o) =>
            `<li class="option" data-label="${escapeHtml(o.label)}" data-group="${escapeHtml(g.id)}"><span class="label">${escapeHtml(o.label)}</span><span class="text">${o.html}</span></li>`,
        )
        .join('\n');
      return `<div class="group">${heading}<ul class="options">\n${options}\n</ul></div>`;
    })
    .join('\n');
  return `<!doctype html><html lang="cs"><head><meta charset="utf-8"><style>${QUESTION_CSS}${COMPOSED_CSS}</style></head><body>
<div id="question">
${contexts}
${parts.stem.map((h) => `<div class="stem-part">${h}</div>`).join('\n')}
${groups}
</div></body></html>`;
}

export function contextHtml(context: ScioCleanContext): string {
  if (!context.paragraphs) return '';
  return context.paragraphs.map((p) => `<p>${inlineHtml(p)}</p>`).join('\n');
}

export type { ContextBlock };
