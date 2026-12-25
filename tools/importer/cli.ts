import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseDraft } from '../../src/domain/answerKey';
import { sha256 } from '../content/contentVersion';
import { cleanDocumentSchema } from './ir';
import { compareWithFingerprints, fingerprintsSchema } from './keyFingerprints';
import {
  readJsonFile,
  stageContentReport,
  stageExtract,
  stageKeyReport,
  reconstructionSummary,
  stageReconstruct,
  stageRender,
} from './pipeline';
import { PublishError, publishContent, publishKey, publishScoring, publishTypes } from './publish';
import { browserRenderer } from './render';
import { confirmByFingerprints, toImporterDraft } from './scio/keyDraft';
import { extractLayout } from './scio/layout';
import { scioDraftSchema } from './scio/outputs';
import { typeRanges, typesByNumber } from './scio/questionTypes';
import { analyzeStructure } from './scio/structure';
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
  key-draft         převezme draft klíče z analýzy SCIO PDF (npm run scio) do pracovního adresáře
  key-check         porovná draft SCIO s otisky (--fingerprints); vypíše jen počet a čísla otázek
  key-confirm       při ÚPLNÉ shodě s otisky zapíše key-confirmations.json (existující nepřepíše)
  publish-scoring   zapíše bodování z meta.json do publikovaného testu (obsah ani klíč nemění)
  publish-types     zapíše typy úloh podle instrukcí v PDF (docs/) do publikovaného testu
  publish-key       po potvrzení každé otázky klíče publikuje ověřený answer-key.json
`;

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const VALUE_FLAGS = ['--work', '--public', '--fingerprints'];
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

/** Soubor s odpověďmi: hláška parseru ani schématu se nevypisuje, mohla by citovat obsah. */
async function readSecret<T>(path: string, parse: (raw: unknown) => T): Promise<T> {
  try {
    return parse(await readJsonFile(path));
  } catch {
    throw new Error(`Soubor nelze načíst nebo má neplatný tvar: ${path}`);
  }
}
const scioDraft = () =>
  readSecret(join(workRoot, 'scio', testId, 'answer-key.draft.json'), (raw) =>
    scioDraftSchema.parse(raw),
  );
const fingerprints = () =>
  readSecret(resolve(flag('--fingerprints') ?? 'klic-otisky.json'), (raw) =>
    fingerprintsSchema.parse(raw),
  );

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
    case 'key-draft': {
      const source = await scioDraft();
      const doc = cleanDocumentSchema.parse(await readJsonFile(paths.ir));
      const pdf = sha256(await readFile(resolve('docs', source.source.fileName)));
      const draft = toImporterDraft(source, doc, pdf);
      await writeFile(paths.draft, `${JSON.stringify(draft, null, 2)}\n`, 'utf8');
      const sure = draft.candidates.filter((c) => c.state === 'candidate').length;
      console.log(`${testId}: draft klíče převzat, jistých ${sure} z ${draft.candidates.length}.`);
      break;
    }
    case 'key-check': {
      const r = compareWithFingerprints(await scioDraft(), await fingerprints());
      console.log(`${testId}: shoda ${r.matched} z ${r.total}.`);
      if (!r.ok) {
        console.log(`Otázky k ověření: ${r.problems.join(', ') || '–'}`);
        process.exitCode = 1;
      }
      break;
    }
    case 'key-confirm': {
      const draft = await readSecret(paths.draft, (raw) => {
        const parsed = parseDraft(raw);
        if (!parsed.ok) throw new Error();
        return parsed.data;
      });
      const confirmations = confirmByFingerprints(await scioDraft(), draft, await fingerprints());
      await writeFile(paths.keyConfirmations, `${JSON.stringify(confirmations, null, 2)}\n`, {
        encoding: 'utf8',
        flag: 'wx',
      });
      console.log(`${testId}: potvrzeno ${confirmations.items.length} odpovědí.`);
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
    case 'publish-scoring': {
      const test = await publishScoring({ workRoot, publicDir, testId, allowSynthetic });
      console.log(
        `Bodování ${test.scoring?.version} zapsáno: ${test.id} (contentVersion ${test.contentVersion} beze změny).`,
      );
      break;
    }
    case 'publish-types': {
      // Jen čistá část analýzy: pro typy se klíč nečte.
      const { source } = JSON.parse(
        await readFile(join(workRoot, 'scio', testId, 'clean.json'), 'utf8'),
      ) as { source: { fileName: string; sha256: string } };
      const pdf = new Uint8Array(await readFile(resolve('docs', source.fileName)));
      const layout = await extractLayout(pdf, source.fileName);
      if (layout.source.sha256 !== source.sha256)
        throw new Error('PDF v docs/ se liší od toho, ze kterého vznikla analýza.');
      const types = typesByNumber(analyzeStructure(layout));
      const test = await publishTypes({ workRoot, publicDir, testId, allowSynthetic }, types);
      const typed = [...types.values()].filter((t) => t !== null).length;
      console.log(
        `${testId}: typ má ${typed} z ${types.size} otázek (contentVersion ${test.contentVersion} beze změny).`,
      );
      for (const r of typeRanges(types))
        console.log(`  ${r.from}–${r.to}: ${r.type ?? 'BEZ TYPU'}`);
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
