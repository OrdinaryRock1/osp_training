import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { CleanDocument, CleanQuestion } from './ir';

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * HTML jedné otázky. VŠECHNY možnosti mají shodný styl (stejná třída, váha 400, barva);
 * z IR se nedá zjistit nic o původním zvýraznění, takže ani výstup nemůže prozradit klíč.
 */
export function questionHtml(question: CleanQuestion): string {
  const stem = question.stem.map((p) => `<p class="stem">${escapeHtml(p)}</p>`).join('\n');
  const options = question.options
    .map(
      (o) =>
        `<li class="option"><span class="label">${escapeHtml(o.label)}</span><span class="text">${escapeHtml(o.text)}</span></li>`,
    )
    .join('\n');
  return `<!doctype html>
<html lang="cs"><head><meta charset="utf-8"><style>
  html, body { margin: 0; background: #fff; }
  body { font: 400 18px/1.45 Arial, Helvetica, sans-serif; color: #111; }
  #question { box-sizing: border-box; width: 760px; padding: 28px 32px; background: #fff; }
  #question, #question * { font-weight: 400; font-style: normal; text-decoration: none; }
  .stem { margin: 0 0 12px; }
  ul.options { list-style: none; margin: 18px 0 0; padding: 0; }
  .option { display: flex; gap: 14px; margin: 0 0 8px; }
  .label { flex: none; width: 1.6em; }
</style></head><body>
<div id="question">
${stem}
<ul class="options">
${options}
</ul>
</div></body></html>`;
}

export interface Renderer {
  /** Vykreslí obrázky otázek do `outDir`; vrací názvy souborů. */
  render(doc: CleanDocument, outDir: string): Promise<string[]>;
}

/** Spustí nainstalovaný Edge, a není-li, Chrome (`playwright-core` prohlížeč nestahuje). */
export async function launchBrowser() {
  const { chromium } = await import('playwright-core');
  const failures: string[] = [];
  for (const channel of ['msedge', 'chrome'] as const) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch (error) {
      failures.push(
        `${channel}: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`,
      );
    }
  }
  throw new Error(
    `Nepodařilo se spustit Edge ani Chrome (vykreslení obrázků je vyžaduje).\n${failures.join('\n')}`,
  );
}

/** Vykreslí otázky přes nainstalovaný Edge nebo Chrome. */
export function browserRenderer(): Renderer {
  return {
    async render(doc, outDir) {
      await mkdir(outDir, { recursive: true });
      const browser = await launchBrowser();
      try {
        const page = await browser.newPage({
          deviceScaleFactor: 2,
          viewport: { width: 800, height: 600 },
        });
        const files: string[] = [];
        for (const question of doc.questions) {
          await page.setContent(questionHtml(question));
          const file = `${question.id}.png`;
          await page.locator('#question').screenshot({ path: join(outDir, file), type: 'png' });
          files.push(file);
        }
        return files;
      } finally {
        await browser.close();
      }
    },
  };
}
