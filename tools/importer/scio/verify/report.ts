import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { workPaths } from '../../workdir';
import { escapeHtml } from '../outputs';
import { toTop } from './cropCheck';
import { manifestSchema } from './manifest';
import { cutRegion, encodePng } from './pixels';
import { readPopplerDoc, resolvePoppler } from './poppler';
import type { VerifyReport } from './run';

const LABEL = /^\([A-H]\)/;

/**
 * HTML sestava pro FAIL a REVIEW: vlevo zdroj (jen zadání a společné texty nad možnostmi, jak je
 * vykresluje Poppler), vpravo náš obrázek. Možnosti ve zdroji se NEZOBRAZUJÍ, protože obsahují
 * označení správné odpovědi; jejich obsah je porovnán automaticky.
 *
 * Levý výřez sahá od horního okraje oblasti otázky po nejvyšší prvek možností (návěští, slovo
 * za návěštím, výřez možnosti) a musí pokrýt celé zadání včetně výřezů zadání (tabulky, grafy);
 * jinak se zobrazí poznámka místo úseknutého obrázku.
 */
export async function writeVerifyHtml(
  pdfPath: string,
  workRoot: string,
  report: VerifyReport,
): Promise<void> {
  const paths = workPaths(workRoot, report.testId);
  const manifest = manifestSchema.parse(
    JSON.parse(await readFile(join(paths.dir, 'render', 'manifest.json'), 'utf8')),
  );
  const doc = await readPopplerDoc(pdfPath, await resolvePoppler());
  const rows: string[] = [];
  try {
    for (const v of report.questions.filter((x) => x.status !== 'PASS')) {
      const q = manifest.questions.find((x) => x.number === v.number)!;
      const pg = doc.pages[q.page - 1]!;
      const area = toTop(pg, q.area);
      const inArea = pg.words.filter((w) => {
        const cx = (w.x0 + w.x1) / 2;
        const cy = (w.y0 + w.y1) / 2;
        return (
          cx >= area.x0 - 1 &&
          cx <= area.x1 + 1 &&
          cy >= area.y0 - 1 &&
          cy <= area.y1 + 1 &&
          w.text.trim()
        );
      });
      const firstLabel = inArea.findIndex((w) => LABEL.test(w.text));
      let left =
        '<p class="note">Zdroj nelze bezpečně zobrazit: zadání nelze oddělit od možností s označením odpovědi, proto se nezobrazuje. Obsah možností je porovnán automaticky.</p>';
      if (firstLabel >= 0) {
        const optionTops = [
          ...inArea.slice(firstLabel).map((w) => w.y0),
          ...q.crops.filter((c) => c.role === 'option').map((c) => toTop(pg, c.region).y0),
        ];
        const cut = Math.min(...optionTops) - 1;
        const stemBottoms = q.crops
          .filter((c) => c.role === 'stem')
          .map((c) => toTop(pg, c.region).y1);
        const stemWordsBelow = inArea.slice(0, firstLabel).some((w) => w.y1 > cut + 0.5);
        const needed = Math.max(
          0,
          ...stemBottoms,
          ...inArea.slice(0, firstLabel).map((w) => w.y1 - 1),
        );
        if (!stemWordsBelow && needed <= cut + 0.5 && cut - area.y0 > 6) {
          const gray = await doc.raster(q.page);
          // zpět do bodů PDF (y nahoru)
          const region = { x0: q.area.x0, x1: q.area.x1, y0: pg.height - cut, y1: q.area.y1 };
          const png = encodePng(cutRegion(gray, pg.height, region, []));
          left = `<img src="data:image/png;base64,${png.toString('base64')}" alt="zdroj"><p class="note">Možnosti zdroje jsou skryty (obsahují označení odpovědi); jejich obsah je porovnán automaticky. Zdroj vykreslil Poppler.</p>`;
        }
      }
      let right = '<p class="note">Obrázek nevznikl.</p>';
      if (q.pngFile) {
        try {
          const bytes = await readFile(join(paths.dir, q.pngFile));
          right = `<img src="data:image/png;base64,${bytes.toString('base64')}" alt="náš obrázek">`;
        } catch {
          right = '<p class="note">Soubor obrázku chybí.</p>';
        }
      }
      rows.push(`<section><h2>Otázka ${v.number} — ${v.status}</h2>
<ul>${v.findings.map((f) => `<li class="${f.level}"><b>${f.level}</b> [${escapeHtml(f.check)}] ${escapeHtml(f.message)}</li>`).join('')}</ul>
<div class="cols"><div><h3>Zdroj (PDF)</h3>${left}</div><div><h3>Náš obrázek</h3>${right}</div></div></section>`);
    }
  } finally {
    await doc.close();
  }
  const page = report.pageFindings.flatMap((p) =>
    p.findings.map(
      (f) =>
        `<li class="${f.level}"><b>${f.level}</b> strana ${p.page}: ${escapeHtml(f.message)}</li>`,
    ),
  );
  const html = `<!doctype html><html lang="cs"><head><meta charset="utf-8"><title>Kontrola ${escapeHtml(report.testId)}</title><style>
body{font:14px/1.4 Arial,sans-serif;margin:24px;color:#111}img{max-width:100%;border:1px solid #bbb}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:16px}section{border-top:2px solid #333;padding-top:8px;margin-top:24px}
.FAIL{color:#a40000}.REVIEW{color:#8a5a00}.note{color:#555;font-style:italic}</style></head><body>
<h1>Kontrola ${escapeHtml(report.testId)}</h1>
<p>PASS ${report.summary.pass}, FAIL ${report.summary.fail}, REVIEW ${report.summary.review} (z ${report.summary.total}). Zdroj: ${escapeHtml(report.tool)}.</p>
<h2>Co se neověřuje</h2><ul>${report.limits.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>
${page.length ? `<h2>Nálezy na úrovni strany</h2><ul>${page.join('')}</ul>` : ''}
${rows.join('\n')}</body></html>`;
  await writeFile(join(paths.reviewDir, 'verify-report.html'), html, 'utf8');
}
