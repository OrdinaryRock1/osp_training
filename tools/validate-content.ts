import { resolve } from 'node:path';
import { validateContent } from './content/validateContent';

const args = process.argv.slice(2);
const allowSynthetic = args.includes('--allow-synthetic');
const dir = resolve(args.find((a) => !a.startsWith('--')) ?? 'public');

const report = await validateContent(dir, { allowSynthetic });

for (const issue of report.issues) {
  console.log(
    `${issue.level === 'error' ? 'CHYBA   ' : 'VAROVÁNÍ'} ${issue.path}: ${issue.message}`,
  );
}
const errors = report.issues.filter((i) => i.level === 'error').length;
console.log(
  `\nValidace obsahu (${dir}): ${report.testsChecked} test(ů), ${errors} chyb, ${report.issues.length - errors} varování.`,
);
process.exit(report.ok ? 0 : 1);
