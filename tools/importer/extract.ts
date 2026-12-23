import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

export interface ExtractedItem {
  text: string;
  x: number;
  y: number;
  /** Skutečné jméno fontu z PDF. */
  fontName: string;
  /** Signály, které označují tučné písmo (prázdné = netučné). */
  boldSignals: string[];
}

export interface ExtractedPage {
  page: number;
  items: ExtractedItem[];
}

export interface Extraction {
  schemaVersion: 1;
  source: { fileName: string; sha256: string };
  pages: ExtractedPage[];
  warnings: string[];
}

const BOLD_NAME = /(bold|black|heavy|semibold|demibold|extrabold)/i;

const STANDARD_FONTS = fileURLToPath(
  new URL('../../node_modules/pdfjs-dist/standard_fonts/', import.meta.url),
).replace(/\\/g, '/');

/**
 * Extrahuje text s pozicí a signály tučného písma. Rozpoznávají se dva signály:
 *  - `font-name`: jméno fontu obsahuje Bold/Black/Heavy…,
 *  - `font-flag`: pdf.js označil font jako tučný.
 * NEROZPOZNÁ falešně tučné písmo kreslené obrysem (render mode); to řeší Fáze 2b nad skutečným PDF.
 */
export async function extractPdf(data: Uint8Array, fileName: string): Promise<Extraction> {
  const sha256 = createHash('sha256').update(data).digest('hex');
  const task = pdfjs.getDocument({
    data: new Uint8Array(data),
    useSystemFonts: false,
    fontExtraProperties: true,
    standardFontDataUrl: STANDARD_FONTS,
  });
  const doc = await task.promise;

  const pages: ExtractedPage[] = [];
  const warnings: string[] = [];
  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
    const page = await doc.getPage(pageNumber);
    const content = await page.getTextContent();
    await page.getOperatorList(); // načte fonty do commonObjs
    const items: ExtractedItem[] = [];
    for (const raw of content.items) {
      if (!('str' in raw) || raw.str === '') continue;
      const font = page.commonObjs.has(raw.fontName)
        ? (page.commonObjs.get(raw.fontName) as { name?: string; bold?: boolean })
        : null;
      const fontName = font?.name ?? raw.fontName;
      const boldSignals: string[] = [];
      if (BOLD_NAME.test(fontName)) boldSignals.push('font-name');
      if (font?.bold === true) boldSignals.push('font-flag');
      if (!font?.name)
        warnings.push(`Strana ${pageNumber}: font „${raw.fontName}“ nemá čitelné jméno.`);
      items.push({
        text: raw.str,
        x: Math.round(raw.transform[4] * 100) / 100,
        y: Math.round(raw.transform[5] * 100) / 100,
        fontName,
        boldSignals,
      });
    }
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    pages.push({ page: pageNumber, items });
  }
  await task.destroy();
  return {
    schemaVersion: 1,
    source: { fileName, sha256 },
    pages,
    warnings: [...new Set(warnings)],
  };
}
