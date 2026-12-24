import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  stageContentReport,
  stageExtract,
  stageKeyReport,
  reconstructionSummary,
  stageReconstruct,
  stageRender,
} from './pipeline';
import { PublishError, publishContent, publishKey } from './publish';
import { browserRenderer } from './render';
import { buildSyntheticPdf, syntheticDemoSections } from './synthetic/makeSyntheticPdf';
import { DEFAULT_WORK_ROOT, workPaths } from './workdir';

const USAGE = `Lokální importní nástroj (jen pro přípravu obsahu; není součástí aplikace)

Použití: npm run importer -- <příkaz> <test-id> [--work <adresář>] [--public <adresář>] [--allow-synthetic] [--replace]

Příkazy (v tomto pořadí):
  synthetic         vytvoří SYNTETICKÉ demo PDF a meta.json v pracovním adresáři (nic ze SCIO)
  extract           PDF → extraction.json
  reconstruct       extrakce → ir.json (čistá reprezentace), answer-key.draft.json, warnings.json
  render            ir.json → questions/*.png (jednotný styl; vyžaduje Edge nebo Chrome)
  reports           kontrola OBSAHU (bez klíče) a šablona potvrzení obsahu do review/
  key-reports       kontrola KLÍČE do review/ (PROZRAZUJE odpovědi; spusťte až když ji chcete provést)
  publish-content   po potvrzení obsahu publikuje test do public/tests/<id>/
                    (--replace vymění už publikovaný obsah; při chybě zůstane původní)
  publish-key       po potvrzení každé otázky klíče publikuje ověřený answer-key.json
`;

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const VALUE_FLAGS = ['--work', '--public'];
const positional = args.filter(
  (a, i) => !a.startsWith('--') && !VALUE_FLAGS.includes(args[i - 1] ?? ''),
);
const [command, testId] = positional;

if (!command || !testId) {
  console.log(USAGE);
  process.exit(command ? 1 : 0);
}

const workRoot = resolve(flag('--work') ?? DEFAULT_WORK_ROOT);
const publicDir = resolve(flag('--public') ?? 'public');
const allowSynthetic = args.includes('--allow-synthetic');
const paths = workPaths(workRoot, testId);

try {
  switch (command) {
    case 'synthetic': {
      if (!testId.startsWith('synthetic-'))
        throw new Error('Id syntetického testu musí začínat „synthetic-“.');
      await mkdir(paths.dir, { recursive: true });
      await writeFile(paths.pdf, buildSyntheticPdf(syntheticDemoSections()));
      await writeFile(
        paths.meta,
        `${JSON.stringify({ schemaVersion: 1, title: 'SYNTETICKÝ TEST (není oficiální)', source: 'syntetická vývojová data', verified: false }, null, 2)}\n`,
      );
      console.log(`Vytvořeno: ${paths.pdf}\nVytvořeno: ${paths.meta}`);
      break;
    }
    case 'extract': {
      const extraction = await stageExtract(paths);
      const items = extraction.pages.reduce((n, p) => n + p.items.length, 0);
      console.log(
        `Extrahováno ${items} textových položek na ${extraction.pages.length} stranách → ${paths.extraction}`,
      );
      extraction.warnings.forEach((w) => console.log(`VAROVÁNÍ ${w}`));
      break;
    }
    case 'reconstruct': {
      const r = await stageReconstruct(paths, testId);
      reconstructionSummary(r).forEach((line) => console.log(line));
      break;
    }
    case 'render': {
      const files = await stageRender(paths, browserRenderer());
      console.log(`Vykresleno ${files.length} obrázků → ${paths.questionsDir}`);
      break;
    }
    case 'reports': {
      const files = await stageContentReport(paths);
      console.log(`Vytvořeno:\n${files.map((f) => `  ${f}`).join('\n')}`);
      console.log(
        '\nTato sestava neobsahuje klíč. Přečtěte si v ní, co kontrola obsahu ověřuje a co ne.',
      );
      break;
    }
    case 'key-reports': {
      const files = await stageKeyReport(paths);
      console.log(`Vytvořeno:\n${files.map((f) => `  ${f}`).join('\n')}`);
      console.log('\nPOZOR: key-review.html prozrazuje správné odpovědi.');
      break;
    }
    case 'publish-content': {
      const test = await publishContent({
        workRoot,
        publicDir,
        testId,
        allowSynthetic,
        replace: args.includes('--replace'),
      });
      console.log(
        `Publikováno: ${test.id} (contentVersion ${test.contentVersion}). Klíč zůstává nepublikovaný.`,
      );
      break;
    }
    case 'publish-key': {
      await publishKey({ workRoot, publicDir, testId, allowSynthetic });
      console.log(`Ověřený klíč publikován pro ${testId}.`);
      break;
    }
    default:
      console.log(USAGE);
      process.exit(1);
  }
} catch (error) {
  if (error instanceof PublishError) {
    console.error('Publikace zamítnuta:');
    error.errors.forEach((e) => console.error(`  - ${e}`));
  } else {
    console.error(error instanceof Error ? error.message : error);
  }
  process.exit(1);
}
