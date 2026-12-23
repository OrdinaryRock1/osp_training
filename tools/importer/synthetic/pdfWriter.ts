/**
 * Minimální generátor PDF pro SYNTETICKÁ testovací data (standardní fonty Helvetica a
 * Helvetica-Bold, pouze ASCII). Slouží výhradně k ověření mechaniky importní pipeline.
 */

export interface PdfLine {
  text: string;
  /** Segmenty řádku; tučné písmo je jen jiný font, žádná další vlastnost. */
  runs?: Array<{ text: string; bold: boolean }>;
}

const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const MARGIN = 56;
const LEADING = 18;
const FONT_SIZE = 12;

function escapePdf(text: string): string {
  if (/[^\x20-\x7e]/.test(text)) throw new Error(`Syntetické PDF podporuje jen ASCII: ${text}`);
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/** Šířka textu v Helvetice (zjednodušeně; stačí pro řazení segmentů na řádku). */
function approxWidth(text: string, bold: boolean): number {
  return text.length * FONT_SIZE * (bold ? 0.58 : 0.54);
}

function pageContent(lines: PdfLine[]): string {
  const ops: string[] = [];
  lines.forEach((line, index) => {
    const y = PAGE_HEIGHT - MARGIN - index * LEADING;
    let x = MARGIN;
    const runs = line.runs ?? [{ text: line.text, bold: false }];
    for (const run of runs) {
      if (run.text === '') continue;
      ops.push(
        `BT /${run.bold ? 'F2' : 'F1'} ${FONT_SIZE} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${escapePdf(run.text)}) Tj ET`,
      );
      x += approxWidth(run.text, run.bold);
    }
  });
  return ops.join('\n');
}

export function buildPdf(allLines: PdfLine[], linesPerPage = 40): Buffer {
  const pages: PdfLine[][] = [];
  for (let i = 0; i < allLines.length; i += linesPerPage)
    pages.push(allLines.slice(i, i + linesPerPage));
  if (pages.length === 0) pages.push([]);

  const objects: string[] = [];
  const add = (body: string) => objects.push(body) && objects.length;

  const catalog = add('<< /Type /Catalog /Pages 2 0 R >>');
  void catalog;
  // 2 = Pages (doplní se po vytvoření stránek)
  objects.push('');
  const f1 = add(
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  );
  const f2 = add(
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  );
  const pageIds: number[] = [];
  for (const lines of pages) {
    const content = pageContent(lines);
    const contentId = add(
      `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
    );
    const pageId = add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
        `/Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
