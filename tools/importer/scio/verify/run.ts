import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ANALYTIC_INSTRUCTION_BODY, isAnalyticInstructionText } from '../instructionText';
import { drawGray } from '../redraw';
import { launchBrowser } from '../../render';
import { workPaths } from '../../workdir';
import { rangeNumber, type SourceCorrection } from '../sourceCorrections';
import { hasSharedText, needsSharedText } from './sharedText';
import {
  checkBlanks,
  checkFormatting,
  checkGlyphs,
  checkLayout,
  checkOptionMarks,
  checkOptionStyles,
  consume,
  consumeFurniture,
  drainContexts,
  questionItems,
  splitChunks,
  sumStatus,
  type ContextExpect,
  type Finding,
} from './checks';
import {
  checkCrop,
  checkOptionSet,
  cropChars,
  glyphRunsIn,
  toTop,
  type OptionImage,
} from './cropCheck';
import { checkGlyphWeights } from './glyphWeight';
import { paragraphStartFindings } from './paragraphs';
import { checkCropSize } from './cropSizeCheck';
import { spaceSplitFindings } from './spaces';
import { extractRendered, settle, snapshot, type RenderedQuestion, type RenderedText } from './dom';
import { manifestSchema, type CropRef, type Manifest } from './manifest';
import { decodePng } from './pixels';
import { readPopplerDoc, resolvePoppler, type PopplerDoc, type PPage } from './poppler';
import { stripWs } from './source';
import { sourceFormat, type TopBox } from './sourceFormat';

export type { VerifyReport, QuestionStatus } from './reportSchema';
import type { VerifyReport, QuestionStatus } from './reportSchema';
interface QuestionVerdict {
  number: number;
  id: string;
  status: QuestionStatus;
  findings: Finding[];
  pngSha256: string | null;
  htmlSha256: string | null;
}

export const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const fileSha = async (p: string) => sha256(await readFile(p));

const LIMITS = [
  'Zdroj čte výhradně Poppler (pdftotext -bbox-layout a -raw, pdftohtml -xml, pdftoppm); parser (pdf.js) ani jeho funkce výřezů se v kontrole nepoužívají. Poppler dává polohy slov, ne jednotlivých znaků: u slov podtržených jen zčásti se poloha znaků odhaduje z poměru šířek písmen.',
  'Podtržení se zjišťuje z vykreslené stránky (souvislá vodorovná čára těsně pod účařím slova); nejasný případ vychází jako rozdíl, ne jako shoda.',
  'Obsah výřezu se porovnává s vykreslením téže oblasti (216 dpi) po souvislých součástech s tolerancí 2 px (jiný vykreslovač vyhlazuje jinak); rozdíl menší než tolerance (např. o jeden pixel posunutá čárka) tak nelze rozlišit.',
  'Správnost obsahu grafu se neposuzuje nad rámec shody s vykreslením stránky a nepřeříznutí; zda je vzorec v textu a výřezu celý, plyne ze slov Poppleru (každé slovo otázky je v textu, nebo ve výřezu).',
  'Obrázek se neověřuje OCR: ověřuje se text a formátování vykresleného HTML, shoda PNG s novým vykreslením HTML a shoda vložených výřezů s hashem v soupisu.',
  'Zbytek rámečku odpovědi se pozná z vykreslené stránky (inkoust navazující za okraj výřezu, tloušťka čar mezi možnostmi); velmi tenká vlasová čára uvnitř okraje může uniknout.',
];

const center = (b: TopBox) => ({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
const inside = (b: TopBox, box: TopBox, pad = 1) => {
  const c = center(b);
  return c.x >= box.x0 - pad && c.x <= box.x1 + pad && c.y >= box.y0 - pad && c.y <= box.y1 + pad;
};

/** Znaky slov uvnitř oblasti (body PDF, y nahoru), bez mezer. */
const areaChars = (page: PPage, area: { x0: number; x1: number; y0: number; y1: number }) => {
  const box = toTop(page, area);
  return stripWs(
    page.words
      .filter((w) => inside(w, box, 1))
      .map((w) => w.text)
      .join(''),
  );
};

const dataUriPng = (src: string): Buffer | null => {
  const m = /^data:image\/png;base64,(.+)$/.exec(src);
  return m ? Buffer.from(m[1]!, 'base64') : null;
};

export interface VerifyOptions {
  pdfPath: string;
  testId: string;
  workRoot: string;
  /** Jen pro testy: opravy zdroje místo výchozího seznamu. */
  corrections?: readonly SourceCorrection[];
  /**
   * Jen pro testy se záměrnou chybou: upraví HTML otázky před kontrolou (včetně vložených
   * výřezů). Porovnání PNG a hashe se u upravené otázky přeskočí.
   */
  mutateHtml?: (questionId: string, html: string) => string;
  /** Jen pro testy: upraví soupis (např. oblast výřezu) před kontrolou. */
  mutateManifest?: (manifest: Manifest) => Manifest;
}

export async function verifyTest(options: VerifyOptions): Promise<VerifyReport> {
  const paths = workPaths(options.workRoot, options.testId);
  const renderDir = join(paths.dir, 'render');
  const manifestRaw = await readFile(join(renderDir, 'manifest.json'), 'utf8');
  let manifest: Manifest = manifestSchema.parse(JSON.parse(manifestRaw));
  const pdfBytes = await readFile(options.pdfPath);
  const pdfSha = sha256(pdfBytes);
  if (pdfSha !== manifest.pdfSha256)
    throw new Error('PDF se liší od PDF, ze kterého byly obrázky vytvořeny (jiný hash).');
  if (options.mutateManifest) manifest = options.mutateManifest(manifest);
  // Poppler (ne Xpdf); `resolvePoppler` vyhodí ToolMissingError, když ho nenajde.
  const tools = await resolvePoppler();
  const doc: PopplerDoc = await readPopplerDoc(options.pdfPath, tools);
  const pageOf = (n: number) => doc.pages[n - 1]!;

  const findings = new Map<number, Finding[]>(manifest.questions.map((q) => [q.number, []]));
  // Nálezy o stylu, rámečku a výřezech nikdy nepojmenují písmeno možnosti: označená možnost by se
  // tak prozradila v konzoli i ve zprávě.
  const scrub = (f: Finding): Finding =>
    /^(leak|figure|crop|mask|png|redraw)/.test(f.check)
      ? { ...f, message: f.message.replace(/ ?(?:Možnost|možnost)\p{L}* [A-H]\b/gu, ' možnost') }
      : f;
  const add = (n: number, f: Finding | Finding[]) =>
    findings.get(n)!.push(...(Array.isArray(f) ? f : [f]).map(scrub));
  const pageFindings = new Map<number, Finding[]>();
  const addPage = (p: number, f: Finding) =>
    pageFindings.set(p, [...(pageFindings.get(p) ?? []), f]);

  const allCrops = new Map<
    string,
    { ref: CropRef; ownNumber: number | null; ownContext: string | null }
  >();
  for (const q of manifest.questions)
    for (const c of q.crops) allCrops.set(c.id, { ref: c, ownNumber: q.number, ownContext: null });
  for (const c of manifest.contexts)
    if (c.crop) allCrops.set(c.crop.id, { ref: c.crop, ownNumber: null, ownContext: c.id });
  const cropText = new Map<string, string>();
  for (const [id, c] of allCrops)
    cropText.set(id, cropChars(pageOf(c.ref.page), toTop(pageOf(c.ref.page), c.ref.region)));

  const browser = await launchBrowser();
  const rendered = new Map<number, RenderedQuestion>();
  const hashes = new Map<number, { png: string | null; html: string | null }>();
  const ctxRendered = new Map<string, RenderedText & { id: string }>();
  const embedded = new Map<string, Buffer>();
  const mutated = new Set<number>();
  const cropFindings = new Map<string, Finding[]>();
  try {
    // Stránka pro pomocné kreslení (překreslované výrazy).
    const drawPage = await browser.newPage();

    // 1) Vykreslení HTML znovu: text, formátování, výřezy a shoda PNG s novým vykreslením.
    for (const q of manifest.questions) {
      if (q.status === 'missing' || !q.htmlFile || !q.pngFile) {
        add(q.number, {
          check: 'missing',
          level: 'REVIEW',
          message: `Otázku nelze automaticky převést (${q.blocked.join('; ') || 'důvod neuveden'}); obrázek nevznikl a ruční přepis se nedělá.`,
        });
        hashes.set(q.number, { png: null, html: null });
        continue;
      }
      const original = await readFile(join(paths.dir, q.htmlFile), 'utf8');
      const html = options.mutateHtml?.(q.id, original) ?? original;
      const wasMutated = html !== original;
      if (wasMutated) mutated.add(q.number);
      // Každá otázka v nové stránce (stejně jako v mostu): rastr nezávisí na tom, co se vykreslilo před ní.
      const page = await browser.newPage({
        deviceScaleFactor: 2,
        viewport: { width: 800, height: 600 },
      });
      await page.setContent(html);
      await settle(page);
      const r = await extractRendered(page);
      rendered.set(q.number, r);
      for (const c of r.contexts) {
        const prev = ctxRendered.get(c.id);
        if (prev && prev.text !== c.text)
          add(q.number, {
            check: 'context-consistency',
            level: 'FAIL',
            message: `Kontext ${c.id} má v obrázcích různý text.`,
          });
        if (!prev) ctxRendered.set(c.id, c);
      }
      for (const c of r.crops) {
        const png = dataUriPng(c.src);
        if (png) embedded.set(`${q.number}|${c.id}`, png);
      }
      const fresh = await snapshot(page);
      // Vykreslení při velké zátěži se výjimečně liší v pár pixelech; zastaralý soubor se liší vždy,
      // proto se při neshodě snímek pořídí znovu (dvakrát), než se hlásí chyba.
      const sameAfterRetries = async (first: Buffer, disk: Buffer) => {
        if (first.equals(disk)) return true;
        for (let i = 0; i < 2; i++) {
          await page.setContent(html);
          if ((await snapshot(page)).equals(disk)) return true;
        }
        return false;
      };
      let onDisk: Buffer | null = null;
      try {
        onDisk = await readFile(join(paths.dir, q.pngFile));
      } catch {
        onDisk = null;
      }
      hashes.set(q.number, { png: onDisk ? sha256(onDisk) : null, html: sha256(html) });
      if (!onDisk)
        add(q.number, { check: 'png', level: 'FAIL', message: 'Soubor obrázku neexistuje.' });
      else if (!wasMutated && !(await sameAfterRetries(fresh, onDisk)))
        add(q.number, {
          check: 'png',
          level: 'FAIL',
          message: 'PNG neodpovídá novému vykreslení uloženého HTML (zastaralé nebo změněné).',
        });
      for (const f of checkLayout(r)) add(q.number, f);
      for (const f of checkGlyphs(r)) add(q.number, f);
      const drawn = r.contexts.map((c) => c.id).join();
      if (drawn !== q.contextIds.join())
        add(q.number, {
          check: 'context-render',
          level: 'FAIL',
          message: `Kontexty vykreslené v obrázku (${drawn || 'žádné'}) se liší od soupisu (${q.contextIds.join() || 'žádné'}).`,
        });
      for (const f of checkOptionStyles(r)) add(q.number, f);
      for (const f of checkOptionMarks(r)) add(q.number, f);
      if (r.options.some((o) => o.bold !== ''))
        add(q.number, {
          check: 'leak-style',
          level: 'FAIL',
          message: 'Některá možnost je v obrázku tučná.',
        });
      if (r.options.length === 0)
        add(q.number, { check: 'options', level: 'FAIL', message: 'Otázka nemá žádné možnosti.' });
      for (const n of r.splitNumbers)
        add(q.number, {
          check: 'number-split',
          level: 'FAIL',
          message: `Číslo „${n}“ je v obrázku rozdělené na dva řádky.`,
        });
      for (const f of paragraphStartFindings(manifest, doc, q, r.paragraphs)) add(q.number, f);
      for (const f of spaceSplitFindings(manifest, doc, q, r.spaced)) add(q.number, f);
      await page.close();
    }

    // 2) Výřezy: soupis proti HTML, hash, měřítko, obsah proti stránce z Poppleru.
    for (const q of manifest.questions) {
      const r = rendered.get(q.number);
      if (!r) continue;
      const expected = [
        ...q.contextIds
          .map((id) => manifest.contexts.find((c) => c.id === id)!.crop)
          .filter(Boolean),
        ...q.crops,
      ] as CropRef[];
      const shown = new Map(r.crops.map((c) => [c.id, c]));
      for (const ref of expected)
        if (!shown.has(ref.id))
          add(q.number, {
            check: 'figure',
            level: 'FAIL',
            message: `Výřez ${ref.id} je v soupisu, ale v obrázku otázky chybí.`,
          });
      for (const c of r.crops)
        if (!expected.some((e) => e.id === c.id))
          add(q.number, {
            check: 'figure',
            level: 'FAIL',
            message: `Obrázek otázky obsahuje výřez ${c.id || '(bez id)'}, který v soupisu není.`,
          });
      for (const ref of expected) {
        const png = embedded.get(`${q.number}|${ref.id}`) ?? null;
        if (png && !mutated.has(q.number) && sha256(png) !== ref.pngSha256)
          add(q.number, {
            check: 'figure-pixels',
            level: 'FAIL',
            message: `Vložený výřez ${ref.id} neodpovídá souboru z mostu (jiný hash).`,
          });
        const key = `${q.number}|${ref.id}`;
        let list = cropFindings.get(key);
        if (!list) {
          const meta = allCrops.get(ref.id)!;
          list = await checkCrop(
            {
              doc,
              manifest,
              ownNumber: meta.ownNumber,
              ownContext: meta.ownContext,
              png,
              skipHash: false,
              draw: (spec, canvas) => drawGray(drawPage, spec, canvas, ref.scale),
            },
            ref,
          );
          cropFindings.set(key, list);
        }
        add(q.number, list);
      }
      for (const ref of expected) {
        const shown = r.crops.find((c) => c.id === ref.id);
        if (shown && ref.role !== 'context')
          add(q.number, checkCropSize(ref.id, shown.shownWidth, ref.region.x1 - ref.region.x0));
      }
      // možnosti: stejné měřítko, okraje, tloušťka čar, všechny buď výřezy, nebo text
      const groups = [...new Set(r.options.map((o) => o.group))];
      for (const g of groups) {
        const opts = r.options.filter((o) => o.group === g);
        const withCrop = opts.filter((o) => o.cropIds.length > 0);
        if (withCrop.length > 0 && withCrop.length < opts.length)
          add(q.number, {
            check: 'leak-style',
            level: 'FAIL',
            message: `Skupina ${g}: jen některé možnosti jsou výřezy (${withCrop.length} z ${opts.length}); všechny musí mít stejnou podobu.`,
          });
        const imgs: OptionImage[] = [];
        for (const o of withCrop) {
          const ref = q.crops.find((c) => c.id === o.cropIds[0]);
          const png = embedded.get(`${q.number}|${o.cropIds[0]}`);
          if (ref && png) imgs.push({ ref, img: decodePng(png) });
        }
        for (const f of checkOptionSet(imgs)) add(q.number, f);
        const glyphs = imgs.map(({ ref, img }) => {
          const src = doc.pages.find((p) => p.page === ref.page)!;
          return { img, region: ref.region, runs: glyphRunsIn(src, ref.region) };
        });
        for (const f of checkGlyphWeights(glyphs)) add(q.number, f);
        // Zobrazená šířka (celé px v atributu width) musí odpovídat přirozené šířce ve stejném poměru.
        const shownCrops = withCrop
          .map((o) => r.crops.find((c) => c.id === o.cropIds[0]))
          .filter(Boolean) as Array<{ shownWidth: number; naturalWidth: number }>;
        if (shownCrops.length > 1) {
          const ratios = shownCrops.map((c) => c.shownWidth / c.naturalWidth).sort((a, b) => a - b);
          const k = ratios[Math.floor(ratios.length / 2)]!;
          if (shownCrops.some((c) => Math.abs(c.shownWidth - c.naturalWidth * k) > 1.2))
            add(q.number, {
              check: 'leak-style',
              level: 'FAIL',
              message: `Skupina ${g}: možnosti jsou v obrázku zobrazeny v jiném měřítku.`,
            });
        }
      }
    }

    // 3) Číslování podle záhlaví v textu zdroje.
    const allNumbers = manifest.questions.map((q) => q.number);
    const headers: number[] = [];
    const chunkOf = new Map<number, { page: number; text: string }>();
    for (const sp of doc.pages) {
      const known = manifest.questions.filter((q) => q.page === sp.page).map((q) => q.number);
      const split = splitChunks(sp.raw, known);
      for (const n of split.order) {
        headers.push(n);
        chunkOf.set(n, { page: sp.page, text: split.chunks.get(n)! });
      }
    }
    for (const n of allNumbers) {
      const c = headers.filter((h) => h === n).length;
      if (c === 0)
        add(n, {
          check: 'numbers',
          level: 'FAIL',
          message: `V textu zdroje nebylo nalezeno záhlaví „${n}.“.`,
        });
      if (c > 1)
        add(n, { check: 'numbers', level: 'FAIL', message: `Číslo ${n} se ve zdroji opakuje.` });
    }
    const expectedAll = Array.from({ length: Math.max(...allNumbers) }, (_, i) => i + 1);
    if (expectedAll.join() !== [...allNumbers].sort((a, b) => a - b).join())
      for (const n of allNumbers)
        add(n, {
          check: 'numbers',
          level: 'REVIEW',
          message: 'Čísla otázek netvoří řadu 1…N bez mezer.',
        });
    else if (headers.join() !== expectedAll.join())
      addPage(0, {
        check: 'numbers',
        level: 'REVIEW',
        message: 'Pořadí záhlaví otázek v textu zdroje není vzestupné.',
      });

    // 4) Text po stranách: úsek před první otázkou a úseky otázek, spotřeba kontextů.
    const ctxById = new Map(manifest.contexts.map((c) => [c.id, c]));
    const cropOf = (id: string) => cropText.get(id) ?? null;
    const consumedCtx = new Set<string>();
    for (const sp of doc.pages) {
      const qs = manifest.questions
        .filter((q) => q.page === sp.page)
        .sort((a, b) => a.number - b.number);
      const pageCtx = manifest.contexts.filter((c) => c.page === sp.page);
      // Strany bez otázek (zdroje, právní doložka) se do obrázků nedostanou.
      if (qs.length === 0) continue;
      const pool: ContextExpect[] = pageCtx.map((c) => {
        // Část společného výřezu: její text je ve výřezu prvního kontextu skupiny.
        if (c.mergedInto) return { id: c.id, text: '', mode: 'bag' as const };
        const r = ctxRendered.get(c.id);
        const figs = c.crop ? (cropText.get(c.crop.id) ?? '') : '';
        if (r && (r.images > 0 || figs))
          return { id: c.id, text: stripWs(figs + r.text), mode: 'bag' as const };
        if (r) return { id: c.id, text: stripWs(r.text), mode: 'ordered' as const };
        // Kontext, který se do obrázků nedává (hranice oddílu, text stránky): znaky z oblasti.
        return { id: c.id, text: areaChars(sp, c.area), mode: 'bag' as const };
      });
      // Kontexty, které se nezobrazily v žádném obrázku: jejich text nelze přiřadit, takže
      // nespotřebovaný text na straně je jen REVIEW, ne FAIL.
      const unverified = pageCtx.filter(
        (c) =>
          ['stimulus', 'text', 'instruction'].includes(c.kind) &&
          !ctxRendered.has(c.id) &&
          !c.mergedInto,
      );
      const leftoverLevel = unverified.length > 0 ? ('REVIEW' as const) : ('FAIL' as const);
      const leftoverNote =
        unverified.length > 0
          ? ` (na straně jsou kontexty bez obrázku: ${unverified.map((c) => c.id).join(', ')}; jejich text nelze přiřadit)`
          : '';
      const { start, chunks, order } = splitChunks(
        sp.raw,
        qs.map((q) => q.number),
      );
      const furniture = consumeFurniture(start);
      if (furniture.found < 2)
        addPage(sp.page, {
          check: 'furniture',
          level: 'REVIEW',
          message: 'Hlavička oddílu nebo patička stránky nemá očekávaný tvar.',
        });
      const used = new Set<string>();
      const first = drainContexts(furniture.rest, pool, used);
      if (first.rest)
        addPage(sp.page, {
          check: 'text-leftover',
          level: leftoverLevel,
          message: `Text na začátku strany není v žádném obrázku: „${first.rest.slice(0, 60)}${first.rest.length > 60 ? '…' : ''}“.${leftoverNote}`,
        });
      for (const n of order) {
        const q = qs.find((x) => x.number === n)!;
        const r = rendered.get(n);
        let rest = chunks.get(n)!;
        if (r) {
          const { items, figures, headings, unknownCrops } = questionItems(
            r,
            cropOf,
            undefined,
            false,
          );
          for (const id of unknownCrops)
            add(n, {
              check: 'figure',
              level: 'FAIL',
              message: `Výřez ${id} nelze přiřadit k oblasti PDF.`,
            });
          for (const h of headings)
            if (h !== 'vlevovpravo' || !stripWs(sp.raw).includes(h))
              add(n, {
                check: 'column-headings',
                level: 'FAIL',
                message:
                  'Nadpisy sloupců „vlevo“ a „vpravo“ se nenacházejí ve zdroji na téže straně.',
              });
          for (const f of checkBlanks(rest, items)) add(n, f);
          const res = consume(rest, items, 'text');
          for (const f of res.findings) add(n, f);
          if (res.findings.length === 0) {
            const drained = drainContexts(res.rest, pool, used);
            rest = drained.rest;
          } else rest = '';
          if (figures !== q.crops.length)
            add(n, {
              check: 'figure',
              level: 'FAIL',
              message: `Počet výřezů v obrázku (${figures}) neodpovídá soupisu.`,
            });
        } else {
          // Otázka bez obrázku: její text se nespotřebuje, ale kontexty za ní ano.
          rest = '';
        }
        if (rest)
          add(n, {
            check: 'text-leftover',
            level: leftoverLevel,
            message: `Ve zdroji následuje text, který obrázek neobsahuje: „${rest.slice(0, 60)}${rest.length > 60 ? '…' : ''}“.${leftoverNote}`,
          });
      }
      for (const c of pageCtx)
        if (!used.has(c.id) && ctxRendered.has(c.id) && !c.mergedInto) {
          const pe = pool.find((p) => p.id === c.id)!;
          for (const q of manifest.questions.filter((x) => x.contextIds.includes(c.id)))
            add(q.number, {
              check: 'context-text',
              level: 'FAIL',
              message: `Kontext ${c.id} (strana ${c.page}) neodpovídá textu zdroje (${pe.mode === 'bag' ? 'znaky' : 'pořadí textu'}).`,
            });
        }
      for (const id of used) consumedCtx.add(id);
    }

    // 5) Přiřazení kontextů podle pořadí v textu zdroje (nezávisle na geometrii parseru).
    const stream = doc.pages.map((p) => ({ page: p.page, text: stripWs(p.raw) }));
    const positions = new Map<string, number>();
    let cursor = 0;
    const globalText = stream.map((s) => s.text).join('\u0001');
    const pageOffset = new Map<number, number>();
    {
      let off = 0;
      for (const s of stream) {
        pageOffset.set(s.page, off);
        off += s.text.length + 1;
      }
    }
    for (const c of manifest.contexts) {
      if (c.mergedInto) continue;
      const r = ctxRendered.get(c.id);
      const areaText = areaChars(pageOf(c.page), c.area);
      const full = areaText || r?.text || '';
      if (!full) continue;
      const base = pageOffset.get(c.page) ?? 0;
      const pageEnd = base + stream.find((s) => s.page === c.page)!.text.length + 1;
      // Kontext z poloviny tabulky: pořadí slov v oblasti se může lišit od pořadí na celé straně
      // (sloupce mimo oblast), proto se hledá kratší začátek, pokud ten delší není ve zdroji.
      let where = -1;
      for (const len of [30, 18, 10]) {
        const sig = full.slice(0, len);
        const idx = globalText.indexOf(sig, Math.max(cursor, base));
        where = idx >= 0 && idx < pageEnd ? idx : globalText.indexOf(sig, base);
        if (where >= 0) break;
        if (full.length <= len) break;
      }
      if (where >= 0) {
        positions.set(c.id, where);
        cursor = Math.max(cursor, where);
      }
    }
    const headerPos = (n: number) => {
      const sp = chunkOf.get(n);
      if (!sp) return -1;
      const text = stream.find((s) => s.page === sp.page)!.text;
      const at = text.indexOf(sp.text.slice(0, 20));
      return (pageOffset.get(sp.page) ?? 0) + Math.max(0, at);
    };
    const isInstruction = (c: Manifest['contexts'][number]) => c.kind === 'instruction';
    // Instrukce oddílu: s nadpisem „INSTRUKCE PRO … ODDÍL“, nebo (leden 2025) bez nadpisu, ale se
    // shodným zněním na stránce analytického oddílu.
    const isSectionHeading = (c: Manifest['contexts'][number]) => {
      const t = ctxRendered.get(c.id)?.text ?? areaChars(pageOf(c.page), c.area);
      return (
        /^INSTRUKCEPRO/i.test(t) ||
        (stripWs(doc.pages[c.page - 1]!.raw).includes('analytický') && isAnalyticInstructionText(t))
      );
    };
    // Nezávisle na parseru: stojí-li ve zdroji znění instrukce analytického oddílu, musí ji
    // obsahovat obrázek každé otázky analytického oddílu, která následuje za ní.
    const instructionBody = stripWs(ANALYTIC_INSTRUCTION_BODY);
    const instructionAt = globalText.indexOf(instructionBody);
    const instructionPage =
      instructionAt < 0
        ? -1
        : (stream.find(
            (x) =>
              (pageOffset.get(x.page) ?? 0) <= instructionAt &&
              instructionAt < (pageOffset.get(x.page) ?? 0) + x.text.length + 1,
          )?.page ?? -1);
    const isShown = (id: string) => {
      const r = ctxRendered.get(id);
      return !!r && (stripWs(r.text) !== '' || r.images > 0 || !!ctxById.get(id)?.crop);
    };
    for (const q of manifest.questions) {
      if (q.status !== 'rendered') continue;
      if (needsSharedText(q.number) && !hasSharedText(q.contextIds, ctxById, isShown))
        add(q.number, {
          check: 'shared-text',
          level: 'REVIEW',
          message:
            'Úloha 24–39 nebo 60–66 nemá v obrázku žádný společný text; zkontrolujte, zda ji lze bez něj vyřešit.',
        });
      // Zdokumentovaná oprava zdroje: rozsahy se u opravované otázky berou jako u jejího vzoru.
      const inRange = rangeNumber(pdfSha, q.number, options.corrections);
      const h = headerPos(q.number);
      const shown = q.contextIds
        .map((id) => ctxById.get(id)!)
        .filter((c) => c.role !== 'column-headings' && !c.mergedInto);
      const unknown = shown.filter((c) => !positions.has(c.id));
      if (h < 0 || unknown.length > 0) {
        add(q.number, {
          check: 'context-assignment',
          level: 'REVIEW',
          message: `Pozici kontextu ${unknown.map((c) => c.id).join(', ') || '—'} v textu zdroje nelze určit.`,
        });
        continue;
      }
      const before = manifest.contexts.filter(
        (c) => positions.has(c.id) && positions.get(c.id)! < h,
      );
      const sections = before.filter((c) => isInstruction(c) && isSectionHeading(c));
      const groups = before.filter((c) => isInstruction(c) && !isSectionHeading(c));
      const sameSection = (c: Manifest['contexts'][number]) =>
        stripWs(doc.pages[c.page - 1]!.raw).includes('analytický') ===
        stripWs(doc.pages[q.page - 1]!.raw).includes('analytický');
      const expected: string[] = [];
      const sec = sections.filter(sameSection).at(-1);
      if (sec) expected.push(sec.id);
      // Skupinová instrukce z jiného oddílu (např. slovní úlohy) nesmí platit pro otázku tohoto oddílu.
      const grp = groups.filter(sameSection).at(-1);
      if (grp) expected.push(grp.id);
      for (const c of manifest.contexts.filter((x) => x.kind === 'stimulus')) {
        const pos = positions.get(c.id);
        if (pos === undefined) continue;
        const m = /TEXTKÚLOHÁM(\d+)AŽ(\d+)/i.exec(globalText.slice(pos, pos + 160));
        if (m && inRange >= Number(m[1]) && inRange <= Number(m[2])) expected.push(c.id);
      }
      // Části společného textu (tabulky, odstavce) patří k nejbližšímu předchozímu „TEXT K ÚLOHÁM n AŽ m“.
      const stimuli = manifest.contexts
        .filter((x) => x.kind === 'stimulus' && positions.has(x.id))
        .map((x) => {
          const pos = positions.get(x.id)!;
          const m = /TEXTKÚLOHÁM(\d+)AŽ(\d+)/i.exec(globalText.slice(pos, pos + 160));
          return { pos, range: m ? ([Number(m[1]), Number(m[2])] as const) : null };
        });
      for (const t of manifest.contexts
        .filter((x) => x.kind === 'text' && positions.has(x.id) && x.role !== 'column-headings')
        .sort((a, b) => positions.get(a.id)! - positions.get(b.id)!)) {
        const tpos = positions.get(t.id)!;
        const prev = stimuli.filter((x) => x.pos < tpos).at(-1);
        if (prev?.range && inRange >= prev.range[0] && inRange <= prev.range[1])
          expected.push(t.id);
      }
      const rq = rendered.get(q.number);
      if (
        instructionPage > 0 &&
        h > instructionAt &&
        stripWs(doc.pages[q.page - 1]!.raw).includes('analytický') &&
        stripWs(doc.pages[instructionPage - 1]!.raw).includes('analytický') &&
        rq &&
        !rq.contexts.some((c) => stripWs(c.text).includes(instructionBody))
      )
        add(q.number, {
          check: 'section-instruction',
          level: 'FAIL',
          message:
            'Instrukce analytického oddílu je ve zdroji, ale v obrázku této otázky chybí (otázky analytického oddílu mají mít instrukci oddílu).',
        });
      const actual = shown.map((c) => c.id);
      if (actual.join() !== expected.join())
        add(q.number, {
          check: 'context-assignment',
          level: 'FAIL',
          message: `Kontexty v obrázku (${actual.join(', ') || 'žádné'}) neodpovídají pořadí v textu zdroje (${expected.join(', ') || 'žádné'}).`,
        });
      if (q.reasons.includes('instruction-scope-uncertain'))
        add(q.number, {
          check: 'context-scope',
          level: 'REVIEW',
          message:
            'Instrukce nemá nadpis „INSTRUKCE PRO … ODDÍL“; z PDF nelze určit, zda platí pro celý oddíl, nebo jen pro skupinu.',
        });
    }

    // 6) Formátování (kurzíva, významové tučné písmo, podtržení) mimo výřezy.
    for (const q of manifest.questions) {
      const r = rendered.get(q.number);
      if (!r) continue;
      const pg = pageOf(q.page);
      const gray = await doc.raster(q.page);
      const area = toTop(pg, q.area);
      const crops = q.crops.map((c) => toTop(pg, c.region));
      // Zadání = slova a úseky před prvním návěštím možnosti v pořadí obsahu (čitatel zlomku
      // v možnosti může ležet výš než návěští, proto se nerozhoduje podle výšky).
      const segs = pg.segments.filter((s) => inside(s, area) && stripWs(s.text));
      const words = pg.words.filter((w) => inside(w, area) && w.text.trim());
      const firstSeg = segs.findIndex((s) => /^\([A-H]\)/.test(s.text.trim()));
      const firstWord = words.findIndex((w) => /^\([A-H]\)/.test(w.text));
      const stemPage: PPage = {
        ...pg,
        segments: firstSeg < 0 ? segs : segs.slice(0, firstSeg),
        words: firstWord < 0 ? words : words.slice(0, firstWord),
      };
      const stemSource = sourceFormat(stemPage, gray, () => true, crops);
      const stemRendered = {
        italic: r.stem.map((s) => s.italic).join(''),
        bold: r.stem.map((s) => s.bold).join(''),
        underline: r.stem.map((s) => s.underline).join(''),
      };
      for (const f of checkFormatting('Zadání', stemSource, stemRendered)) add(q.number, f);
      for (const cid of q.contextIds) {
        const c = ctxById.get(cid)!;
        const cr = ctxRendered.get(cid);
        if (!cr || c.source !== 'auto') continue;
        const cpg = pageOf(c.page);
        const cgray = await doc.raster(c.page);
        const carea = toTop(cpg, c.area);
        const fmt = sourceFormat(cpg, cgray, (b) => inside(b, carea), []);
        for (const f of checkFormatting(`Kontext ${cid}`, fmt, cr)) add(q.number, f);
      }
    }
  } finally {
    await browser.close();
  }

  // 7) Výsledek.
  const verdicts: QuestionVerdict[] = manifest.questions
    .map((q) => {
      const f = [
        ...new Map(
          (findings.get(q.number) ?? []).map((x) => [`${x.check}|${x.message}`, x]),
        ).values(),
      ];
      return {
        number: q.number,
        id: q.id,
        status: sumStatus(f),
        findings: f,
        pngSha256: hashes.get(q.number)?.png ?? null,
        htmlSha256: hashes.get(q.number)?.html ?? null,
      };
    })
    .sort((a, b) => a.number - b.number);
  let irSha: string | null = null;
  try {
    irSha = await fileSha(paths.ir);
  } catch {
    irSha = null;
  }
  const summary = {
    pass: verdicts.filter((v) => v.status === 'PASS').length,
    fail: verdicts.filter((v) => v.status === 'FAIL').length,
    review: verdicts.filter((v) => v.status === 'REVIEW').length,
    total: verdicts.length,
  };
  const report: VerifyReport = {
    schemaVersion: 1,
    testId: options.testId,
    tool: doc.tool,
    pdfSha256: pdfSha,
    manifestSha256: sha256(manifestRaw),
    irSha256: irSha,
    summary,
    limits: LIMITS,
    pageFindings: [...pageFindings].map(([page, f]) => ({ page, findings: f })),
    questions: verdicts,
  };
  await doc.close();
  await mkdir(paths.reviewDir, { recursive: true });
  const reportText = `${JSON.stringify(report, null, 2)}\n`;
  await writeFile(join(paths.reviewDir, 'verify-report.json'), reportText, 'utf8');
  // Šablona pro uzavření REVIEW: všechno ve stavu TODO; přepsat na `accepted` a uložit jako
  // `verify-resolutions.json` může jen uživatel po vlastní kontrole (nástroje to nikdy nedělají).
  const template = {
    schemaVersion: 1,
    testId: options.testId,
    reportSha256: sha256(reportText),
    questions: Object.fromEntries(
      verdicts.filter((v) => v.status === 'REVIEW').map((v) => [String(v.number), 'TODO']),
    ),
    pages: Object.fromEntries(
      report.pageFindings.filter((p) => p.findings.length).map((p) => [String(p.page), 'TODO']),
    ),
  };
  await writeFile(
    join(paths.reviewDir, 'verify-resolutions.template.json'),
    `${JSON.stringify(template, null, 2)}\n`,
    'utf8',
  );
  return report;
}
