import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { analyzePdf } from './run';

const USAGE = `Analýza oficiálních SCIO PDF (Fáze 2b; jen lokální příprava, nic se nepublikuje)

Použití: npm run scio -- <soubor.pdf | adresář> [--out <adresář>] [--no-render]

Pro každé PDF vznikne v <out>/<test-id>/ (výchozí tools/work/scio, mimo public/ a v .gitignore):
  clean.json                čistý obsah (bez jakéhokoli označení odpovědí)
  answer-key.draft.json     SPOILER: kandidáti odpovědí (nikdy se nepublikuje)
  analysis.json             souhrn (počty, formáty, kontrola titulní strany)
  review/content-review.html   kontrola obsahu (bez kandidátů)
  review/key-review.html       kontrola klíče (PROZRAZUJE odpovědi)
  review/*.template.json    šablony potvrzení (vše TODO; nic není ověřeno)
  questions/*.png           vykreslené čisté otázky (vyžaduje Edge nebo Chrome)
`;

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const target = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--out');
if (!target) {
  console.log(USAGE);
  process.exit(0);
}
const outDir = resolve(flag('--out') ?? join('tools', 'work', 'scio'));
const render = !args.includes('--no-render');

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

for (const file of files) {
  const { summary, dir } = await analyzePdf(file, { outDir, render });
  const q = summary.questions;
  console.log(
    `${summary.testId}: stran ${summary.pagesTotal} (s otázkami ${summary.pagesWithQuestions}), otázek ${q.total}, rekonstruováno ${q.reconstructed}, ruční kontrola ${q.manual}; draft klíče: kandidátů ${summary.draft.candidates}/${summary.draft.groups}, nejistých ${summary.draft.uncertain}; titulní strana: ${summary.cover.status} → ${dir}`,
  );
}
