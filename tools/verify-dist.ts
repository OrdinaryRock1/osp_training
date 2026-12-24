/**
 * Kontrola produkčního buildu: žádná syntetická data, zdrojová PDF, drafty ani klíč mimo
 * povolené soubory a žádná zmínka o dev-fixtures v kódu.
 */
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { validateContent } from './content/validateContent';

const dist = resolve('dist');
const report = await validateContent(dist, { allowSynthetic: false });
const errors = report.issues
  .filter((i) => i.level === 'error')
  .map((i) => `${i.path}: ${i.message}`);

const assets = join(dist, 'assets');
for (const file of await readdir(assets)) {
  if (!file.endsWith('.js') && !file.endsWith('.css')) continue;
  const text = await readFile(join(assets, file), 'utf8');
  if (/__dev-fixtures__|dev-fixtures/.test(text))
    errors.push(`assets/${file}: obsahuje odkaz na dev-fixtures.`);
  if (/dev-only-preview|dev\/nahled/.test(text))
    errors.push(`assets/${file}: obsahuje interní náhled neověřených testů.`);
}

if (errors.length) {
  console.error('Kontrola produkčního buildu selhala:');
  errors.forEach((e) => console.error(`  - ${e}`));
  process.exit(1);
}
console.log(`Kontrola produkčního buildu: v pořádku (${report.testsChecked} test(ů) v katalogu).`);
