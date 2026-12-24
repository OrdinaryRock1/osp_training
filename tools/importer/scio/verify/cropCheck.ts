import type { Finding } from './checks';
import type { GlyphRun } from './glyphWeight';
import type { CropRef, Manifest } from './manifest';
import {
  compareImages,
  cutRegion,
  decodePng,
  inkAtBorder,
  inkContinuesOutside,
  margins,
  missingLines,
  strokeStats,
  type Img,
} from './pixels';
import type { PopplerDoc, PPage, PWord } from './poppler';
import { checkRedraw, type DrawFn } from './redrawCheck';
import { canon, stripWs } from './source';
import type { TopBox } from './sourceFormat';

/**
 * Kontrola výřezů proti stránce vykreslené nástrojem Poppler. Nepoužívá pdf.js ani nic z
 * importéru: obsah výřezu se porovnává po souvislých součástech s tímtéž místem stránky,
 * text uvnitř výřezu se bere z `pdftotext -bbox-layout`, písma z `pdftohtml -xml`.
 */

export const LABEL_WORD = /^\([A-H]\)/;

/** Oblast z bodů PDF (y nahoru) na souřadnice Poppleru (y dolů). */
export const toTop = (
  page: { height: number },
  b: { x0: number; y0: number; x1: number; y1: number },
): TopBox => ({ x0: b.x0, x1: b.x1, y0: page.height - b.y1, y1: page.height - b.y0 });

const centerOf = (b: TopBox) => ({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
const contains = (box: TopBox, p: { x: number; y: number }) =>
  p.x >= box.x0 && p.x <= box.x1 && p.y >= box.y0 && p.y <= box.y1;
const intersects = (a: TopBox, b: TopBox) =>
  a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

/** Jádro slova: obdélník Poppleru zahrnuje prostor pro dříky a háčky, vlastní písmo je uvnitř. */
const core = (w: PWord): TopBox => {
  const h = w.y1 - w.y0;
  return { x0: w.x0 + 0.3, x1: w.x1 - 0.3, y0: w.y0 + 0.24 * h, y1: w.y1 - 0.2 * h };
};

/** Znaky slov ve výřezu (střed slova uvnitř), bez mezer. */
export function cropChars(page: PPage, crop: { region: TopBox } | TopBox): string {
  const region = 'region' in crop ? crop.region : crop;
  return stripWs(
    page.words
      .filter((w) => contains(region, centerOf(w)))
      .map((w) => w.text)
      .join(''),
  );
}

/** Slova ve výřezu jako úseky v souřadnicích PDF (y nahoru) pro měření síly tahů. */
export function glyphRunsIn(
  page: PPage,
  region: { x0: number; y0: number; x1: number; y1: number },
): GlyphRun[] {
  const box = toTop(page, region);
  return page.words
    .filter((w) => contains(box, centerOf(w)))
    .map((w) => ({
      str: canon(w.text),
      x: w.x0,
      w: w.x1 - w.x0,
      y0: page.height - w.y1,
      y1: page.height - w.y0,
    }));
}

export interface CropContext {
  doc: PopplerDoc;
  manifest: Manifest;
  /** Číslo otázky, do které výřez patří; `null` u kontextu. */
  ownNumber: number | null;
  ownContext: string | null;
  /** PNG výřezu vložený do obrázku otázky (po případné záměrné změně). */
  png: Buffer | null;
  /** Hash PNG se neporovnává (záměrná změna v testu). */
  skipHash: boolean;
  /** Vykreslení soupisu znaků a čar (prohlížeč); jen pro výrazy kreslené znovu z dat PDF. */
  draw?: DrawFn | null;
}

export async function checkCrop(ctx: CropContext, crop: CropRef): Promise<Finding[]> {
  const out: Finding[] = [];
  const fail = (check: string, message: string) =>
    out.push({ check, level: 'FAIL', message: `Výřez „${crop.alt}“: ${message}` });
  const page = ctx.doc.pages[crop.page - 1];
  if (!page) {
    fail('crop', `strana ${crop.page} neexistuje.`);
    return out;
  }
  const region = toTop(page, crop.region);
  const gray = await ctx.doc.raster(crop.page);
  const masksTop = crop.masks.map((m) => toTop(page, m));

  // a) text uvnitř výřezu
  const own = ctx.manifest.questions.find((q) => q.number === ctx.ownNumber);
  const ownAreas: TopBox[] = [];
  if (own) ownAreas.push(toTop(page, own.area));
  // Společný výřez více kontextů (jedna tabulka rozdělená mezi sloupce nebo řádky) smí obsahovat
  // text všech svých částí.
  const ownCtxIds = new Set(
    ctx.manifest.contexts
      .filter(
        (c) =>
          c.id === ctx.ownContext || (ctx.ownContext !== null && c.mergedInto === ctx.ownContext),
      )
      .map((c) => c.id),
  );
  for (const c of ctx.manifest.contexts)
    if (ownCtxIds.has(c.id)) ownAreas.push(toTop(page, c.area));
  const foreignAreas = [
    ...ctx.manifest.questions
      .filter((q) => q.page === crop.page && q.number !== ctx.ownNumber)
      .map((q) => ({ box: toTop(page, q.area), what: `otázky ${q.number}` })),
    ...ctx.manifest.contexts
      .filter((c) => c.page === crop.page && !ownCtxIds.has(c.id) && c.crop === null)
      .map((c) => ({ box: toTop(page, c.area), what: `kontextu ${c.id}` })),
  ];
  let labelsInside = 0;
  for (const w of page.words) {
    if (w.text.trim() === '') continue;
    const c = centerOf(w);
    const centerIn = contains(region, c);
    const coreIn = intersects(core(w), region);
    if (!centerIn && !coreIn) continue;
    // Vodorovně jsou rámečky slov přesné; svisle (dříky, háčky, indexy) se útržek pozná z pixelů.
    if (centerIn && (w.x0 + 0.3 < region.x0 - 0.7 || w.x1 - 0.3 > region.x1 + 0.7))
      fail('figure-cut', `slovo „${w.text.slice(0, 20)}“ je uříznuté okrajem výřezu.`);
    else if (!centerIn && coreIn)
      fail('figure-cut', `slovo „${w.text.slice(0, 20)}“ zasahuje do výřezu jen částí.`);
    if (!centerIn) continue;
    if (
      ctx.ownNumber !== null &&
      w.text === `${ctx.ownNumber}.` &&
      w.x0 < region.x0 + 40 &&
      ownAreas.length
    )
      fail('leak-figure', 'obsahuje číslo otázky.');
    if (crop.role !== 'context' && LABEL_WORD.test(w.text)) {
      labelsInside++;
      fail('leak-figure', `obsahuje návěští možnosti ${w.text.slice(0, 4)}.`);
    }
    const foreign = foreignAreas.find(
      (f) => contains(f.box, c) && !ownAreas.some((o) => contains(o, c)),
    );
    if (foreign)
      fail('figure-neighbour', `obsahuje text ${foreign.what} („${w.text.slice(0, 20)}“).`);
    if (
      ownAreas.length > 0 &&
      !ownAreas.some((o) => contains({ ...o, y0: o.y0 - 1, y1: o.y1 + 1 }, c))
    )
      fail('figure-neighbour', `obsahuje text mimo svou otázku („${w.text.slice(0, 20)}“).`);
  }
  void labelsInside;
  for (const m of masksTop)
    for (const w of page.words)
      if (w.text.trim() && intersects(core(w), m))
        fail('mask', `zabílená čára rámečku zasahuje do textu „${w.text.slice(0, 20)}“.`);

  // Výraz vykreslený znovu z dat PDF: zdrojová stránka je tučná a s rámečkem, proto se obrázek
  // nesrovnává s jejími pixely, ale soupis znaků a čar se ověřuje proti Poppleru.
  if (crop.redraw) {
    out.push(
      ...(await checkRedraw(crop, {
        page,
        gray,
        ours: ctx.png ? decodePng(ctx.png) : null,
        draw: ctx.draw ?? null,
      })),
    );
    return out;
  }

  // b) tučné písmo v možnosti (označení odpovědi) a v zadání, které není při výřezu vidět v textu
  if (crop.role === 'option')
    for (const s of page.segments)
      if (
        s.bold &&
        stripWs(s.text) &&
        contains(region, centerOf(s)) &&
        !LABEL_WORD.test(s.text.trim())
      )
        fail('leak-style', `obsahuje tučné písmo („${s.text.trim().slice(0, 20)}“).`);

  // c) útržek: inkoust na vykreslení stránky pokračuje za okraj výřezu
  for (const side of inkContinuesOutside(gray, page.height, crop.region, crop.masks))
    fail(
      'figure-cut',
      `obsah (znak nebo čára) pokračuje za okraj výřezu (${side}); možná je useknutý nebo je v něm zbytek rámečku.`,
    );

  // d) náš obrázek proti vykreslení stránky
  if (!ctx.png) {
    fail('png', 'obrázek výřezu není v HTML otázky.');
    return out;
  }
  const ours = decodePng(ctx.png);
  const expectW = Math.round((crop.region.x1 - crop.region.x0) * crop.scale);
  const expectH = Math.round((crop.region.y1 - crop.region.y0) * crop.scale);
  if (ours.width !== crop.widthPx || ours.height !== crop.heightPx)
    fail(
      'crop-scale',
      `rozměr obrázku (${ours.width}×${ours.height} px) neodpovídá soupisu (${crop.widthPx}×${crop.heightPx}).`,
    );
  if (Math.abs(ours.width - expectW) > 2 || Math.abs(ours.height - expectH) > 2)
    fail(
      'crop-scale',
      `měřítko obrázku neodpovídá oblasti (${ours.width}×${ours.height} px, očekáváno ${expectW}×${expectH}).`,
    );
  const theirs = cutRegion(gray, page.height, crop.region, crop.masks);
  const diff = compareImages(ours, theirs);
  if (diff.missing > 0)
    fail(
      'crop-content',
      `v obrázku chybí ${diff.missing} součástí, které na stránce PDF jsou (např. exponent, řádek tabulky, znaménko nebo čára; ${diff.where ?? ''}).`,
    );
  if (diff.extra > 0)
    fail('crop-content', `obrázek obsahuje ${diff.extra} součástí navíc proti stránce PDF.`);
  for (const line of missingLines(ours, theirs, diff.dx, diff.dy, gray.scale))
    fail('figure-line', `v obrázku chybí nakreslená čára výrazu (${line}).`);
  const sides = inkAtBorder(ours);
  if (sides.length > 0)
    fail(
      'figure-cut',
      `obsah obrázku se dotýká okraje (${sides.join(', ')}): útržek nebo zbytek rámečku.`,
    );
  return out;
}

export interface OptionImage {
  ref: CropRef;
  img: Img;
}

/** Možnosti jedné otázky: stejné měřítko, okraje, odsazení a síla tahů (jinak by prozrazovaly klíč). */
export function checkOptionSet(options: OptionImage[]): Finding[] {
  if (options.length < 2) return [];
  const out: Finding[] = [];
  const fail = (message: string) => out.push({ check: 'leak-style', level: 'FAIL', message });
  const scales = options.map((o) => o.img.width / (o.ref.region.x1 - o.ref.region.x0));
  if (Math.max(...scales) - Math.min(...scales) > 0.03 * scales[0]!)
    fail('Možnosti otázky mají různé měřítko výřezu.');
  if (new Set(options.map((o) => o.ref.pad.toFixed(2))).size > 1)
    fail('Možnosti otázky mají různý okraj výřezu.');
  if (
    Math.max(...options.map((o) => o.ref.region.x0)) -
      Math.min(...options.map((o) => o.ref.region.x0)) >
    0.1
  )
    fail('Možnosti otázky nemají společný levý okraj (jiné odsazení).');
  const ms = options.map((o) => margins(o.img));
  if (ms.some((m) => !m)) fail('Některá možnost je v obrázku prázdná.');
  else {
    const med = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]!;
    for (const side of ['top', 'bottom', 'right'] as const) {
      const vals = ms.map((m) => m![side]);
      const m = med(vals);
      if (vals.some((v) => Math.abs(v - m) > 2.5))
        fail(
          `Možnosti se liší okrajem výřezu (${side === 'top' ? 'nahoře' : side === 'bottom' ? 'dole' : 'vpravo'}).`,
        );
    }
  }
  // Tučné písmo nebo zbytek rámečku zesílí tahy o celý pixel. Přirozený rozdíl mezi výrazy (jiné
  // znaky, zlomek) je menší: porovnává se průměr i nejtenčí čtvrtina tahů.
  const strokes = options.map((o) => strokeStats(o.img));
  const avgs = strokes.map((s) => s.avg);
  const lows = strokes.map((s) => s.p25);
  const avgSpread = Math.max(...avgs) - Math.min(...avgs);
  const lowSpread = Math.max(...lows) - Math.min(...lows);
  // Výrazy kreslené znovu z dat PDF nemají váhu písma (vždy netučné, soupis je ověřen proti zdroji
  // a obrázek proti soupisu), tloušťka tahů drobných výrazů se proto nesrovnává.
  const redrawnSet = options.every((o) => o.ref.redraw);
  if (!redrawnSet && (avgSpread > 1.0 || (lowSpread >= 1 && avgSpread > 0.6)))
    fail('Možnosti se liší tloušťkou písma nebo čar (tučné písmo nebo rámeček).');
  return out;
}
