import { basename, resolve } from 'node:path';
import { bridgeTest } from './bridge';
import { testIdFromFileName } from './run';

const USAGE = `Most z analýzy SCIO PDF do importního pracovního adresáře (nic nepublikuje)

Použití: npm run scio:bridge -- <soubor.pdf>

Matematiku, grafy, tabulky a obrázky převádí automatickými výřezy ze zdrojového PDF (obecná
pravidla v crops.ts, žádné ruční přepisy ani souřadnice). Otázku, kterou nelze bezpečně převést,
nechá bez obrázku (stav „missing“ = REVIEW) a vypíše důvod.
Vytvoří tools/work/<test-id>/{ir.json, meta.json, questions/*.png, render/*}.
meta.json má vždy verified:false a limity oddílů 35 a 50 minut (scioexams.com).
Dál pokračuje stávající importér: reports → potvrzení obsahu → publish-content.
`;

const MONTHS: Record<string, string> = {
  '01': 'leden',
  '02': 'únor',
  '03': 'březen',
  '04': 'duben',
  '05': 'květen',
  '06': 'červen',
  '07': 'červenec',
  '08': 'srpen',
  '09': 'září',
  '10': 'říjen',
  '11': 'listopad',
  '12': 'prosinec',
};

const target = process.argv[2];
if (!target) {
  console.log(USAGE);
  process.exit(0);
}
const file = resolve(target);
const name = basename(file);
const m = /^OSP_(\d{4})-(\d{2})_[a-z]+(?:_([AB]))?\.pdf$/i.exec(name);
if (!m) throw new Error(`Název souboru „${name}“ neodpovídá vzoru OSP_RRRR-MM_mesic[_A|B].pdf.`);
const [, year, month, variant] = m;
const monthName = MONTHS[month!];
if (!monthName) throw new Error(`Neznámý měsíc „${month}“.`);
const testId = testIdFromFileName(name);

const result = await bridgeTest({
  pdfPath: file,
  testId,
  workRoot: resolve('tools', 'work'),
  meta: {
    title: `SCIO OSP – ${monthName} ${year}${variant ? ` (varianta ${variant})` : ''}`,
    source: name,
    date: `${year}-${month}`,
    dateLabel: `${monthName} ${year}`,
    variant: variant ?? null,
  },
});
console.log(
  `${testId}: ${result.questions} otázek s obrázkem (jen text ${result.textOnly}, s výřezy ${result.withCrops}), výřezů ${result.crops}, nepřevedeno ${result.blocked.length}`,
);
for (const b of result.blocked) console.log(`  - otázka ${b.number}: ${b.reasons.join('; ')}`);
for (const note of result.notes) console.log(`  - ${note}`);
