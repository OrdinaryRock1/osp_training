import { readdir } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { testIdFromFileName } from './run';
import { ToolMissingError } from './verify/poppler';
import { verifyTest } from './verify/run';

const USAGE = `Kontrola vykresleného obsahu proti zdrojovému PDF (jen lokální, nic nepublikuje)

Použití: npm run scio:verify -- <soubor.pdf | adresář>

Předpoklady: pro dané PDF už proběhl \`npm run scio:bridge\`; v PATH je \`pdftotext\`.
Výstup: tools/work/<test-id>/review/verify-report.json (+ .html pro FAIL a REVIEW).
Stav otázky: PASS jen když prošly všechny kontroly; neprovedená nebo nejistá kontrola = REVIEW.
`;

const target = process.argv[2];
if (!target) {
  console.log(USAGE);
  process.exit(0);
}
const path = resolve(target);
let files: string[];
try {
  files = (await readdir(path))
    .filter((f) => f.toLowerCase().endsWith('.pdf'))
    .sort()
    .map((f) => join(path, f));
} catch {
  files = [path];
}

let failed = false;
for (const file of files) {
  const testId = testIdFromFileName(basename(file));
  try {
    const report = await verifyTest({ pdfPath: file, testId, workRoot: resolve('tools', 'work') });
    const s = report.summary;
    console.log(`${testId}: PASS ${s.pass}, FAIL ${s.fail}, REVIEW ${s.review} (z ${s.total})`);
    const { writeVerifyHtml } = await import('./verify/report');
    await writeVerifyHtml(file, resolve('tools', 'work'), report);
  } catch (error) {
    if (error instanceof ToolMissingError) {
      console.error(
        `ZASTAVENO: ${error.message}\nKontrola potřebuje Poppler (ne Xpdf); nenahrazuji ho stejným parserem.`,
      );
      process.exit(2);
    }
    failed = true;
    console.error(
      `${testId}: kontrola neproběhla: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
if (failed) process.exit(1);
