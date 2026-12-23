import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { WorkPaths } from '../../workdir';
import { manifestSchema } from './manifest';
import { resolutionsSchema, verifyReportSchema } from './reportSchema';

const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const tryRead = async (path: string) => {
  try {
    return await readFile(path);
  } catch {
    return null;
  }
};

export const REPORT_FILE = 'verify-report.json';
export const RESOLUTIONS_FILE = 'verify-resolutions.json';

/**
 * Brána před publikací: test smí projít jen s aktuální kontrolou bez FAIL a bez nevyřešeného
 * REVIEW (a se soupisem `render/manifest.json`). Vrací seznam důvodů odmítnutí.
 * Bez soupisu projde jen syntetický vývojový test; skutečný test bez soupisu se odmítne.
 */
export async function checkVerifyGate(
  paths: WorkPaths,
  options: { synthetic?: boolean } = {},
): Promise<string[]> {
  const manifestBytes = await tryRead(join(paths.dir, 'render', 'manifest.json'));
  if (!manifestBytes) {
    if (options.synthetic) return [];
    return [
      'Chybí soupis vykresleného obsahu (render/manifest.json): test nebyl převeden mostem `npm run scio:bridge` a zkontrolován `npm run scio:verify`.',
    ];
  }
  const errors: string[] = [];
  const reportBytes = await tryRead(join(paths.reviewDir, REPORT_FILE));
  if (!reportBytes)
    return [
      'Chybí zpráva o kontrole proti PDF (spusťte `npm run scio:verify -- docs/<soubor>.pdf`).',
    ];
  const parsed = verifyReportSchema.safeParse(JSON.parse(reportBytes.toString('utf8')));
  if (!parsed.success) return ['Zpráva o kontrole (verify-report.json) má neplatný tvar.'];
  const report = parsed.data;
  const manifest = manifestSchema.parse(JSON.parse(manifestBytes.toString('utf8')));

  // Zastaralá zpráva: cokoli, co kontrola viděla, se muselo změnit.
  if (report.manifestSha256 !== sha(manifestBytes))
    errors.push('Zpráva o kontrole je zastaralá: soupis vykresleného obsahu má jiný hash.');
  if (report.pdfSha256 !== manifest.pdfSha256)
    errors.push('Zpráva o kontrole je zastaralá: hash PDF se liší od soupisu.');
  const irBytes = await tryRead(paths.ir);
  if (!irBytes || report.irSha256 !== sha(irBytes))
    errors.push('Zpráva o kontrole je zastaralá: ir.json má jiný hash.');
  for (const q of manifest.questions) {
    const v = report.questions.find((x) => x.number === q.number);
    if (!v) {
      errors.push(`Otázka ${q.number} ve zprávě o kontrole chybí.`);
      continue;
    }
    if (q.pngFile) {
      const png = await tryRead(join(paths.dir, q.pngFile));
      if (!png || v.pngSha256 !== sha(png))
        errors.push(`Zpráva o kontrole je zastaralá: obrázek otázky ${q.number} má jiný hash.`);
    }
    if (q.htmlFile) {
      const html = await tryRead(join(paths.dir, q.htmlFile));
      if (!html || v.htmlSha256 !== sha(html))
        errors.push(`Zpráva o kontrole je zastaralá: HTML otázky ${q.number} má jiný hash.`);
    }
  }
  if (errors.length) return errors;

  const failed = report.questions.filter((q) => q.status === 'FAIL').map((q) => q.number);
  if (failed.length)
    errors.push(`Kontrola proti PDF selhala (FAIL) u otázek: ${failed.join(', ')}.`);

  // Uzavření REVIEW: jen samostatný soubor od uživatele, vázaný na hash této zprávy.
  const review = report.questions.filter((q) => q.status === 'REVIEW').map((q) => q.number);
  const pageReview = report.pageFindings.filter((p) => p.findings.length > 0).map((p) => p.page);
  if (review.length || pageReview.length) {
    const resBytes = await tryRead(join(paths.reviewDir, RESOLUTIONS_FILE));
    const res = resBytes
      ? resolutionsSchema.safeParse(JSON.parse(resBytes.toString('utf8')))
      : null;
    if (!res?.success) {
      errors.push(
        `Nevyřešené REVIEW u otázek ${review.join(', ') || '—'}${pageReview.length ? ` a stran ${pageReview.join(', ')}` : ''}: chybí platný soubor ${RESOLUTIONS_FILE}, který uzavírá uživatel.`,
      );
    } else {
      if (res.data.testId !== report.testId)
        errors.push(`${RESOLUTIONS_FILE} patří k jinému testu.`);
      if (res.data.reportSha256 !== sha(reportBytes))
        errors.push(`${RESOLUTIONS_FILE} se vztahuje k jiné (starší) zprávě o kontrole.`);
      const open = review.filter((n) => res.data.questions[String(n)] !== 'accepted');
      const openPages = pageReview.filter((p) => res.data.pages[String(p)] !== 'accepted');
      if (open.length) errors.push(`Nevyřešené REVIEW u otázek: ${open.join(', ')}.`);
      if (openPages.length) errors.push(`Nevyřešené REVIEW u stran: ${openPages.join(', ')}.`);
    }
  }
  return errors;
}
