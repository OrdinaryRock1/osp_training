import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { parseDraft } from '../../src/domain/answerKey';
import { cleanDocumentSchema, type CleanDocument } from './ir';
import { extractPdf, type Extraction } from './extract';
import { reconstructSimple, type Reconstruction } from './reconstructSimple';
import {
  keyReviewHtml,
  contentReviewHtml,
  contentConfirmationsTemplate,
  keyConfirmationsTemplate,
} from './reports';
import type { Renderer } from './render';
import type { WorkPaths } from './workdir';
import { join } from 'node:path';

export type Reconstructor = (extraction: Extraction, testId: string) => Reconstruction;

async function writeJson(path: string, value: unknown) {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

export async function readJsonFile(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8')) as unknown;
}

/** 1) PDF → extrakce (text, pozice, signály tučného písma). */
export async function stageExtract(paths: WorkPaths): Promise<Extraction> {
  const data = await readFile(paths.pdf);
  const extraction = await extractPdf(new Uint8Array(data), 'source.pdf');
  await writeJson(paths.extraction, extraction);
  return extraction;
}

/** 2) Extrakce → čistá reprezentace + draft klíče + varování. Nic se nepublikuje. */
export async function stageReconstruct(
  paths: WorkPaths,
  testId: string,
  reconstruct: Reconstructor = reconstructSimple,
): Promise<Reconstruction> {
  const extraction = (await readJsonFile(paths.extraction)) as Extraction;
  const result = reconstruct(extraction, testId);
  // Čistá reprezentace i draft musí projít schématem (a IR nemůže nést zvýraznění).
  const doc = cleanDocumentSchema.parse(result.document);
  const draft = parseDraft(result.draft);
  if (!draft.ok) throw new Error(`Draft klíče je neplatný: ${draft.errors.join('; ')}`);
  await writeJson(paths.ir, doc);
  await writeJson(paths.draft, draft.data);
  await writeJson(paths.warnings, result.warnings);
  return result;
}

/** 3) Čistá reprezentace → obrázky otázek jednotným stylem. */
export async function stageRender(paths: WorkPaths, renderer: Renderer): Promise<string[]> {
  const doc = cleanDocumentSchema.parse(await readJsonFile(paths.ir));
  return renderer.render(doc, paths.questionsDir);
}

/**
 * 4a) Kontrola OBSAHU: sestava bez jakékoli informace o klíči a šablona potvrzení obsahu.
 * Nevzniká tu žádný soubor, který by prozrazoval odpovědi.
 */
export async function stageContentReport(paths: WorkPaths): Promise<string[]> {
  const doc: CleanDocument = cleanDocumentSchema.parse(await readJsonFile(paths.ir));
  await mkdir(paths.reviewDir, { recursive: true });
  const report = join(paths.reviewDir, 'content-review.html');
  const template = join(paths.reviewDir, 'content-confirmations.template.json');
  await writeFile(report, contentReviewHtml(doc), 'utf8');
  await writeJson(template, contentConfirmationsTemplate(doc));
  return [report, template];
}

/**
 * 4b) Kontrola KLÍČE: PROZRAZUJE odpovědi, proto se spouští samostatným příkazem,
 * až když ji chce uživatel skutečně provést (typicky po absolvování testu).
 */
export async function stageKeyReport(paths: WorkPaths): Promise<string[]> {
  const doc: CleanDocument = cleanDocumentSchema.parse(await readJsonFile(paths.ir));
  const draftResult = parseDraft(await readJsonFile(paths.draft));
  if (!draftResult.ok) throw new Error(`Draft klíče je neplatný: ${draftResult.errors.join('; ')}`);
  await mkdir(paths.reviewDir, { recursive: true });
  const report = join(paths.reviewDir, 'key-review.html');
  const template = join(paths.reviewDir, 'key-confirmations.template.json');
  await writeFile(report, keyReviewHtml(doc, draftResult.data), 'utf8');
  await writeJson(template, keyConfirmationsTemplate(doc, draftResult.data));
  return [report, template];
}

/**
 * Textový výpis po rekonstrukci (to, co vidí uživatel v terminálu před kontrolou obsahu).
 * Záměrně neobsahuje nic o klíči: jen počet nejistých kandidátů, bez otázek a písmen.
 */
export function reconstructionSummary(result: {
  document: CleanDocument;
  draft: { candidates: Array<{ state: string }> };
  warnings: Array<{ questionId: string | null; message: string }>;
}): string[] {
  const uncertain = result.draft.candidates.filter((c) => c.state === 'uncertain').length;
  return [
    `Otázek: ${result.document.questions.length}. Kandidáti klíče uloženi odděleně (nejistých: ${uncertain}; podrobnosti až v kontrole klíče).`,
    ...result.warnings.map((w) => `VAROVÁNÍ ${w.questionId ?? '-'}: ${w.message}`),
  ];
}
