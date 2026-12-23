import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { launchBrowser } from '../render';
import { extractLayout } from './layout';
import {
  buildClean,
  buildDraft,
  contextHtml,
  escapeHtml,
  isBlocking,
  questionHtml,
  withContentStatus,
  type ScioClean,
  type ScioDraft,
} from './outputs';
import { analyzeStructure, type Structure } from './structure';

/** Id testu odvozené z názvu souboru (`OSP_2026-03_brezen_A.pdf` → `osp-2026-03-brezen-a`). */
export function testIdFromFileName(fileName: string): string {
  return basename(fileName, '.pdf')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

const norm = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');

export interface CoverCheck {
  fileName: {
    year: string | null;
    month: string | null;
    monthName: string | null;
    variant: string | null;
  };
  /** Co se z titulní strany podařilo přečíst jako text. */
  coverTextFound: { year: boolean; monthName: boolean; variant: boolean };
  status: 'match' | 'mismatch' | 'not-verifiable';
  note: string;
}

export function checkCover(fileName: string, structure: Structure): CoverCheck {
  const m = /^OSP_(\d{4})-(\d{2})_([a-z]+?)(?:_([A-Z]))?\.pdf$/i.exec(basename(fileName));
  const parts = {
    year: m?.[1] ?? null,
    month: m?.[2] ?? null,
    monthName: m?.[3] ?? null,
    variant: m?.[4] ?? null,
  };
  const text = norm((structure.cover?.lines ?? []).join(' '));
  const found = {
    year: parts.year ? text.includes(parts.year) : false,
    monthName: parts.monthName ? text.includes(norm(parts.monthName)) : false,
    variant: parts.variant
      ? text.includes(`osp${parts.variant.toLowerCase()}`) || /ospa|ospb/.test(text)
      : false,
  };
  // Název na titulní straně může být nečitelný jako text (např. vektorové písmo).
  const readable = found.year || found.monthName || /osp[ab]/.test(text);
  if (!m)
    return {
      fileName: parts,
      coverTextFound: found,
      status: 'not-verifiable',
      note: 'Název souboru neodpovídá očekávanému vzoru.',
    };
  if (!readable)
    return {
      fileName: parts,
      coverTextFound: found,
      status: 'not-verifiable',
      note: 'Titulní strana neobsahuje čitelný název testu (jen statistiky). Zkontrolujte ručně.',
    };
  const wrongVariant = parts.variant
    ? /osp[ab]/.test(text) && !text.includes(`osp${parts.variant.toLowerCase()}`)
    : false;
  const ok = (!parts.year || found.year) && (!parts.monthName || found.monthName) && !wrongVariant;
  return {
    fileName: parts,
    coverTextFound: found,
    status: ok ? 'match' : 'mismatch',
    note: ok
      ? 'Měsíc, rok a varianta z názvu souboru souhlasí s titulní stranou.'
      : 'Údaje z názvu souboru se liší od titulní strany.',
  };
}

// ---------- souhrn (bez spoilerů) ----------

export interface Summary {
  testId: string;
  sourceFile: string;
  pagesTotal: number;
  pagesWithQuestions: number;
  questions: {
    total: number;
    reconstructed: number;
    manual: number;
    byReason: Record<string, number>;
  };
  optionFormats: Record<string, number>;
  contexts: { total: number; reconstructed: number; manual: number };
  draft: {
    groups: number;
    candidates: number;
    uncertain: number;
    uncertainByNote: Record<string, number>;
    signals: { bold: number; frame: number };
  };
  cover: CoverCheck;
  coverFacts: Record<string, string>;
  fonts: { producer: string | null; created: string | null };
  problems: string[];
}

export function summarize(
  testId: string,
  fileName: string,
  layout: Awaited<ReturnType<typeof extractLayout>>,
  structure: Structure,
  clean: ScioClean,
  draft: ScioDraft,
): Summary {
  const byReason: Record<string, number> = {};
  for (const q of clean.questions) for (const r of q.reasons) byReason[r] = (byReason[r] ?? 0) + 1;
  const optionFormats: Record<string, number> = {};
  for (const q of structure.questions) {
    const key = q.clean.groups.map((g) => g.options.map((o) => o.label).join('')).join(' + ');
    optionFormats[key] = (optionFormats[key] ?? 0) + 1;
  }
  const uncertainByNote: Record<string, number> = {};
  let groups = 0;
  let candidates = 0;
  let bold = 0;
  let frame = 0;
  for (const q of draft.questions)
    for (const g of q.groups) {
      groups++;
      if (g.state === 'candidate') candidates++;
      else uncertainByNote[g.note ?? 'neznámé'] = (uncertainByNote[g.note ?? 'neznámé'] ?? 0) + 1;
      for (const mark of g.marks) {
        if (mark.signals.includes('bold')) bold++;
        if (mark.signals.includes('frame')) frame++;
      }
    }
  return {
    testId,
    sourceFile: fileName,
    pagesTotal: layout.source.pages,
    pagesWithQuestions: structure.pages.filter((p) => p.kind === 'test').length,
    questions: {
      total: clean.questions.length,
      reconstructed: clean.questions.filter((q) => q.status === 'reconstructed').length,
      manual: clean.questions.filter((q) => q.status === 'manual').length,
      byReason,
    },
    optionFormats,
    contexts: {
      total: clean.contexts.length,
      reconstructed: clean.contexts.filter((c) => c.status === 'reconstructed').length,
      manual: clean.contexts.filter((c) => c.status === 'manual').length,
    },
    draft: {
      groups,
      candidates,
      uncertain: groups - candidates,
      uncertainByNote,
      signals: { bold, frame },
    },
    cover: checkCover(fileName, structure),
    coverFacts: structure.cover?.fields ?? {},
    fonts: { producer: layout.info.producer, created: layout.info.created },
    problems: structure.problems,
  };
}

// ---------- kontrolní sestavy ----------

const STYLE = `<style>
  body { font: 15px/1.4 system-ui, sans-serif; margin: 24px; color: #111; max-width: 1100px; }
  .banner { background: #fff4d6; border: 1px solid #c9a227; padding: 10px 14px; margin-bottom: 18px; }
  .spoiler { background: #fde2e2; border-color: #c0392b; }
  .q { border: 1px solid #bbb; margin: 14px 0; padding: 10px 14px; }
  .q h3 { margin: 0 0 6px; font-size: 16px; }
  .ctx { background: #f1f1f1; border-left: 4px solid #888; padding: 6px 12px; margin: 18px 0 6px; }
  .manual { background: #fff4d6; }
  .badge { font-size: 12px; padding: 1px 7px; border-radius: 9px; background: #ddd; margin-left: 6px; }
  .badge.ok { background: #cfe9cf; } .badge.warn { background: #f6d58f; }
  img { max-width: 560px; height: auto; border: 1px solid #ddd; }
  table { border-collapse: collapse; } th, td { border: 1px solid #bbb; padding: 4px 8px; text-align: left; }
  code { background: #eee; padding: 1px 4px; }
</style>`;

export function contentReviewHtml(clean: ScioClean): string {
  const shown = new Set<string>();
  const body = clean.questions
    .map((q) => {
      const ctxHtml = q.contextIds
        .filter((id) => !shown.has(id))
        .map((id) => {
          shown.add(id);
          const c = clean.contexts.find((x) => x.id === id);
          if (!c) return '';
          const title = `${c.kind === 'instruction' ? 'Instrukce' : c.kind === 'stimulus' ? 'Zdrojový text' : 'Doplňující text'} (strana ${c.page}; úlohy ${c.appliesTo[0] ?? '?'}–${c.appliesTo[c.appliesTo.length - 1] ?? '?'}; rozsah: ${c.appliesToSource})`;
          return `<div class="ctx"><strong>${escapeHtml(title)}</strong>${
            c.status === 'manual'
              ? `<p class="manual"><strong>Vyžaduje ruční kontrolu</strong> (${c.reasons.map(escapeHtml).join(', ')}). Obsah (graf, tabulka nebo obrázek) se automaticky nerekonstruuje; je ve zdrojovém PDF na straně ${c.page}.</p>`
              : contextHtml(c)
          }</div>`;
        })
        .join('\n');
      const badge =
        q.status === 'reconstructed'
          ? '<span class="badge ok">rekonstruováno</span>'
          : '<span class="badge warn">ruční kontrola</span>';
      const info = q.reasons.length
        ? `<div>Poznámky: ${q.reasons.map((r) => `<code>${escapeHtml(r)}</code>`).join(' ')}</div>`
        : '';
      const view =
        q.status === 'reconstructed'
          ? `<img src="../questions/${q.id}.png" alt="Vykreslená otázka ${q.number}">`
          : `<p class="manual"><strong>Otázka se automaticky nerekonstruuje</strong> (strana ${q.page} zdrojového PDF). Nic se nedoplňuje ani neodhaduje.</p>`;
      return `${ctxHtml}<div class="q" id="${q.id}"><h3>Otázka ${q.number}${badge}</h3>${info}${view}</div>`;
    })
    .join('\n');
  return `<!doctype html><html lang="cs"><head><meta charset="utf-8"><title>Kontrola obsahu – ${escapeHtml(clean.testId)}</title>${STYLE}</head><body>
<div class="banner"><strong>Lokální kontrolní sestava – nepublikovat. Neobsahuje žádné kandidáty odpovědí.</strong><br>
<strong>Co ověřuje:</strong> že vykreslený obraz je úplný a čitelný a odpovídá rekonstruovanému obsahu.<br>
<strong>Co NEověřuje:</strong> věrnost vůči zdrojovému PDF. To má správné odpovědi vyznačené (tučně nebo rámečkem), takže porovnání se zdrojem klíč prozradí. Otázky označené „ruční kontrola“ se musí zkontrolovat přímo ve zdrojovém PDF.<br>
Potvrzení každé otázky zapište do <code>content-confirmations.json</code> (šablona v této složce). Nic není automaticky označeno za ověřené.</div>
<h1>Kontrola obsahu: ${escapeHtml(clean.testId)}</h1>
${body}
</body></html>`;
}

export function keyReviewHtml(draft: ScioDraft): string {
  const rows = draft.questions
    .map((q) =>
      q.groups
        .map(
          (g, i) =>
            `<tr><td>${i === 0 ? q.number : ''}</td><td>${escapeHtml(g.id)} (${escapeHtml(g.labels.join(''))})</td><td>${g.state === 'candidate' ? 'kandidát' : '<strong>NEJISTÉ</strong>'}</td><td>${escapeHtml(g.candidate ?? '—')}</td><td>${escapeHtml(g.marks.map((m) => `${m.label}:${m.signals.join('+')}`).join(', ') || '—')}</td><td>${escapeHtml(g.note ?? '')}</td><td>${i === 0 ? (q.contentStatus === 'manual' ? 'ruční kontrola obsahu' : '') : ''}</td></tr>`,
        )
        .join(''),
    )
    .join('\n');
  return `<!doctype html><html lang="cs"><head><meta charset="utf-8"><title>Kontrola klíče – ${escapeHtml(draft.testId)}</title>${STYLE}</head><body>
<div class="banner spoiler"><strong>POZOR: prozrazuje správné odpovědi.</strong> Lokální kontrolní sestava – nepublikovat. Kandidát je jen návrh z tučného písma nebo rámečku, nic není ověřené. Každou otázku a skupinu potvrďte nebo opravte v <code>key-confirmations.json</code>.</div>
<h1>Kontrola klíče: ${escapeHtml(draft.testId)}</h1>
<table><thead><tr><th>Otázka</th><th>Skupina</th><th>Stav</th><th>Kandidát</th><th>Označené možnosti (signál)</th><th>Poznámka</th><th>Obsah</th></tr></thead><tbody>
${rows}
</tbody></table></body></html>`;
}

// ---------- spuštění ----------

export interface AnalyzeOptions {
  outDir: string;
  render: boolean;
  now?: Date;
}

export interface AnalyzeResult {
  testId: string;
  summary: Summary;
  dir: string;
}

const writeJson = (path: string, value: unknown) =>
  writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');

export async function analyzePdf(pdfPath: string, options: AnalyzeOptions): Promise<AnalyzeResult> {
  const fileName = basename(pdfPath);
  const testId = testIdFromFileName(fileName);
  const data = new Uint8Array(await readFile(pdfPath));
  const layout = await extractLayout(data, fileName);
  const structure = analyzeStructure(layout);
  const source = { fileName, sha256: layout.source.sha256, pages: layout.source.pages };
  const clean = buildClean(structure, source, testId);
  const draft = withContentStatus(
    buildDraft(structure, { fileName, sha256: source.sha256 }, testId, options.now ?? new Date()),
    clean,
  );
  const summary = summarize(testId, fileName, layout, structure, clean, draft);

  const dir = join(options.outDir, testId);
  await mkdir(join(dir, 'review'), { recursive: true });
  await writeJson(join(dir, 'clean.json'), clean);
  await writeJson(join(dir, 'answer-key.draft.json'), draft);
  await writeJson(join(dir, 'analysis.json'), summary);
  await writeJson(join(dir, 'review', 'content-confirmations.template.json'), {
    schemaVersion: 1,
    testId,
    items: clean.questions.map((q) => ({ questionId: q.id, decision: 'TODO' })),
  });
  await writeJson(join(dir, 'review', 'key-confirmations.template.json'), {
    schemaVersion: 1,
    model: 'proposal-option-groups',
    testId,
    items: draft.questions.flatMap((q) =>
      q.groups.map((g) => ({ questionId: q.id, groupId: g.id, decision: 'TODO' })),
    ),
  });
  await writeFile(join(dir, 'review', 'content-review.html'), contentReviewHtml(clean), 'utf8');
  await writeFile(join(dir, 'review', 'key-review.html'), keyReviewHtml(draft), 'utf8');

  // Zastaralé obrázky by u otázky, která je dnes `manual`, vypadaly jako zkontrolovaný obsah.
  await rm(join(dir, 'questions'), { recursive: true, force: true });
  if (options.render) {
    await mkdir(join(dir, 'questions'), { recursive: true });
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage({
        deviceScaleFactor: 2,
        viewport: { width: 800, height: 600 },
      });
      for (const q of clean.questions) {
        if (q.status !== 'reconstructed' || !q.content) continue;
        await page.setContent(questionHtml(q.content));
        await page
          .locator('#question')
          .screenshot({ path: join(dir, 'questions', `${q.id}.png`), type: 'png' });
      }
    } finally {
      await browser.close();
    }
  }
  return { testId, summary, dir };
}

export { isBlocking };
