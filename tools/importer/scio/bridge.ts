import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cleanDocumentSchema, type CleanDocument } from '../ir';
import { launchBrowser } from '../render';
import { workPaths } from '../workdir';
import {
  finalizeCrops,
  PAD,
  planContext,
  planQuestion,
  type CropGeometry,
  type CropSpec,
  type QuestionPlan,
} from './crops';
import { bodyFontSize, cropScale, OPTION_WIDTH_PX, STEM_WIDTH_PX } from './cropSize';
import { CROP_SCALE, PdfRenderer, type Rect } from './figures';
import { cutRedrawn, type RedrawGeometry } from './redraw';
import { InkGrid } from './inkgrid';
import { extractLayout } from './layout';
import {
  buildClean,
  composeQuestionHtml,
  escapeHtml,
  inlineHtml,
  type RenderGroup,
} from './outputs';
import { analyzeStructure, type Paragraph, type ReviewReason } from './structure';
import type { SourceCorrection } from './sourceCorrections';
import { snapshot } from './verify/dom';
import { unevenGlyphs, type GlyphImage } from './verify/glyphWeight';
import type { CropRef, Manifest } from './verify/manifest';
import { decodePng } from './verify/pixels';

export interface BridgeOptions {
  pdfPath: string;
  testId: string;
  workRoot: string;
  /** Jen pro testy: opravy zdroje místo výchozího seznamu. */
  corrections?: readonly SourceCorrection[];
  meta: {
    title: string;
    source: string;
    date: string | null;
    dateLabel: string | null;
    variant: string | null;
  };
}

export interface BridgeResult {
  questions: number;
  /** Otázky převedené jen textem. */
  textOnly: number;
  /** Otázky s aspoň jedním výřezem (vzorec, tabulka, graf, obrázek). */
  withCrops: number;
  /** Otázky, které se nepodařilo bezpečně převést (REVIEW). */
  blocked: Array<{ number: number; reasons: string[] }>;
  crops: number;
  notes: string[];
}

const SECTION_IDS = ['verbalni', 'analyticky'];
const plainOf = (p: Paragraph) => p.map((i) => i.text).join('');
const CONTEXT_KINDS = ['instruction', 'stimulus', 'text'];
/** Pixelů obrazovky na bod PDF u odsazení textu a kontextových výřezů. */
export const PX_PER_PT = 1.29;
const px = (pt: number) => Math.round(pt * PX_PER_PT);
const size = (v: number) => Math.round(v * 100) / 100;
/** Časové limity oddílů (s): https://www.scioexams.com/obecne-studijni-predpoklady */
export const SECTION_TIME_LIMITS: Record<string, number> = { verbalni: 2100, analyticky: 3000 };

/** Důvody, které se řeší výřezem; ostatní (např. nečekaná návěští) znamenají, že se otázka nepřevede. */
const CROPPABLE: ReadonlySet<ReviewReason> = new Set([
  'has-image',
  'has-graphic',
  'has-table',
  'math-symbol',
  'baseline-shift',
  'indentation',
  'text-order',
  'text-coverage',
  'line-hyphenation',
  'option-text-empty',
  'stem-empty',
  'two-option-groups',
  'instruction-scope-uncertain',
  'shared-context-graphic',
  'shared-context-table',
]);

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const png = (b: Buffer) => ({ w: b.readUInt32BE(16), h: b.readUInt32BE(20) });
const rectOf = (r: Rect) => ({ x0: r.x0, x1: r.x1, y0: r.y0, y1: r.y1 });

interface Rendered {
  ref: CropRef;
  dataUrl: string;
}

/**
 * Sestaví z automatického rozboru pracovní adresář pro stávající importní kroky (`ir.json`,
 * `meta.json`, `questions/*.png`) a soupis vykresleného obsahu pro kontrolu (`render/manifest.json`,
 * `render/html/*.html`). Matematika, grafy, tabulky a obrázky se přebírají automatickými výřezy ze
 * zdrojového PDF podle obecných pravidel (`crops.ts`); žádné ruční souřadnice ani přepisy.
 * Nic nepublikuje a nic neoznačuje za ověřené: `meta.verified` je vždy `false`.
 */
export async function bridgeTest(options: BridgeOptions): Promise<BridgeResult> {
  const { pdfPath, testId } = options;
  const pdfBytes = await readFile(pdfPath);
  const layout = await extractLayout(new Uint8Array(pdfBytes), pdfPath);
  const structure = analyzeStructure(layout, options.corrections);
  const source = { fileName: pdfPath, sha256: layout.source.sha256, pages: layout.source.pages };
  const clean = buildClean(structure, source, testId);

  const renderer = await PdfRenderer.open(pdfPath);
  const grids = new Map<number, InkGrid>();
  const gridOf = async (page: number) => {
    let g = grids.get(page);
    if (!g) {
      g = new InkGrid(await renderer.gray(page), layout.pages[page - 1]!.height);
      grids.set(page, g);
    }
    return g;
  };
  const renderCrop = async (
    spec: CropSpec,
    geo: CropGeometry & { redrawn?: RedrawGeometry },
    id: string,
    extra?: Partial<Pick<CropRef, 'table'>>,
  ): Promise<Rendered> => {
    const bytes = geo.redrawn
      ? geo.redrawn.png
      : await renderer.crop({ page: spec.page, ...geo.region }, spec.masks);
    const { w, h } = png(bytes);
    return {
      ref: {
        id,
        role: spec.role,
        page: spec.page,
        roi: rectOf(spec.roi),
        region: rectOf(geo.region),
        ink: rectOf(geo.ink),
        masks: spec.masks.map(rectOf),
        pad: geo.pad,
        scale: CROP_SCALE,
        widthPx: w,
        heightPx: h,
        alt: spec.alt,
        label: spec.label ?? null,
        group: spec.group ?? null,
        table: extra?.table ?? spec.table ?? false,
        pngSha256: sha256(bytes),
        redraw:
          geo.redrawn && spec.redraw
            ? {
                runs: spec.redraw.spec.runs,
                rules: spec.redraw.spec.rules,
                canvas: rectOf(spec.redraw.canvas),
                cropPx: { x0: geo.redrawn.cropPx.x0, y0: geo.redrawn.cropPx.y0 },
              }
            : null,
      },
      dataUrl: `data:image/png;base64,${bytes.toString('base64')}`,
    };
  };

  try {
    // 1) Kontexty: text z rozboru, nebo výřez celého kontextu.
    const contextHtml = new Map<string, string>();
    const contextCrop = new Map<string, CropRef>();
    const contextBlocked = new Map<string, string[]>();
    const manifestContexts: Manifest['contexts'] = [];
    // Kontexty, které se vyřezávají: sousední oblasti spojené souvislou čarou nebo výplní (tabulka
    // rozdělená mezi sloupce nebo po řádcích) se vyřežou jedním výřezem, jinak by každý kus
    // useknul tabulku. Výřez dostane první kontext skupiny, ostatní na něj odkazují.
    const cropPlans = new Map<string, { spec: CropSpec; into: string | null }>();
    {
      const eligible = clean.contexts.filter(
        (c) =>
          CONTEXT_KINDS.includes(c.kind) &&
          c.role !== 'column-headings' &&
          c.status === 'manual' &&
          c.reasons.every((r) => CROPPABLE.has(r as ReviewReason)),
      );
      const specs = new Map<string, CropSpec>();
      for (const c of eligible) {
        const sc = structure.contexts.find((x) => x.id === c.id)!;
        specs.set(
          c.id,
          planContext(layout.pages[c.page - 1]!, sc.area, sc.graphicArea, `Kontext ${c.id}`),
        );
      }
      const parent = new Map<string, string>(eligible.map((c) => [c.id, c.id]));
      const find = (id: string): string => {
        let r = id;
        while (parent.get(r) !== r) r = parent.get(r)!;
        return r;
      };
      for (const a of eligible)
        for (const b of eligible) {
          if (a.id >= b.id || a.page !== b.page) continue;
          const ink = await gridOf(a.page);
          if (ink.linked(specs.get(a.id)!.roi, specs.get(b.id)!.roi))
            parent.set(find(b.id), find(a.id));
        }
      const order = eligible.map((c) => c.id);
      for (const c of eligible) {
        const root = find(c.id);
        const members = order.filter((id) => find(id) === root);
        const first = members[0]!;
        if (members.length === 1) {
          cropPlans.set(c.id, { spec: specs.get(c.id)!, into: null });
        } else if (c.id === first) {
          const rects = members.map((id) => specs.get(id)!.roi);
          const roi = {
            x0: Math.min(...rects.map((r) => r.x0)),
            x1: Math.max(...rects.map((r) => r.x1)),
            y0: Math.min(...rects.map((r) => r.y0)),
            y1: Math.max(...rects.map((r) => r.y1)),
          };
          cropPlans.set(c.id, {
            spec: { ...specs.get(c.id)!, roi, alt: `Kontext ${members.join(', ')}` },
            into: null,
          });
        } else cropPlans.set(c.id, { spec: specs.get(c.id)!, into: first });
      }
    }
    for (const ctx of clean.contexts) {
      const sc = structure.contexts.find((c) => c.id === ctx.id)!;
      let src: Manifest['contexts'][number]['source'] = 'none';
      let crop: CropRef | null = null;
      let mergedInto: string | null = null;
      const blocked: string[] = [];
      if (!CONTEXT_KINDS.includes(ctx.kind)) {
        // hranice oddílu a text stránky se do obrázků otázek nedávají
      } else if (ctx.role === 'column-headings') {
        src = 'headings';
      } else if (ctx.status === 'manual') {
        const unsupported = ctx.reasons.filter((r) => !CROPPABLE.has(r as ReviewReason));
        if (unsupported.length) blocked.push(...unsupported.map((r) => `kontext: ${r}`));
        else {
          const plan = cropPlans.get(ctx.id)!;
          const spec = plan.spec;
          const ink = await gridOf(ctx.page);
          if (spec.drawnBar)
            blocked.push(
              'kontext: nakreslená svislá čára, která není znakem ani částí tabulky nebo grafu',
            );
          else if (plan.into) {
            // Část větší grafiky, kterou vyřezává první kontext skupiny.
            if (contextHtml.has(plan.into)) {
              mergedInto = plan.into;
              src = 'crop';
              contextHtml.set(ctx.id, '');
            } else blocked.push(`kontext: společný výřez s ${plan.into} se nepodařil`);
          } else {
            // Kontext se vyřezává celou svou oblastí (včetně šedého podkladu instrukce); kontrola
            // jen, že obsah nepřesahuje okraj a oblast není prázdná.
            // Kolem oblasti se nechá okraj: každá strana se zvětšuje (nejvýš o 4 b), dokud její
            // nejkrajnější pixely neobsahují inkoust (čáry, okraje podkladu a přesahy písmen leží
            // přesně na hranici oblasti nebo těsně za ní).
            const grow = { left: 1, right: 1, top: 1, bottom: 1 };
            const at = () => ({
              x0: spec.roi.x0 - grow.left,
              x1: spec.roi.x1 + grow.right,
              y0: spec.roi.y0 - grow.bottom,
              y1: spec.roi.y1 + grow.top,
            });
            // Každá strana se nejdřív zvětšuje (do 4 b), dokud nejkrajnější pixely neobsahují
            // inkoust (čára nebo okraj podkladu, který patří k obsahu a leží přes hranici oblasti).
            // Když to nepomůže (na hranici leží cizí pruh, např. záhlaví další otázky), strana se
            // zmenšuje dovnitř (do 3 b), dokud pruh nevypadne.
            const sideFree = (side: 'left' | 'right' | 'top' | 'bottom', offset: number) => {
              const saved = grow[side];
              grow[side] = offset;
              const ok = ink.freeSides(at(), [])[side];
              grow[side] = saved;
              return ok;
            };
            for (const side of ['left', 'right', 'top', 'bottom'] as const) {
              const offsets = [1, 1.5, 2, 2.5, 3, 3.5, 4, 0.5, 0, -0.5, -1, -1.5, -2, -2.5, -3];
              const found = offsets.find((o) => sideFree(side, o));
              if (found !== undefined) grow[side] = found;
            }
            const region = at();
            const body = ink.bbox(region, []);
            if (!body) blocked.push('kontext: výřez je prázdný');
            else if (!Object.values(ink.freeSides(region, [])).every(Boolean)) {
              const bad = Object.entries(ink.freeSides(region, []))
                .filter(([, v]) => !v)
                .map(([k]) => k);
              blocked.push(
                `kontext: obsah zasahuje přes okraj výřezu (možná useknutý; strana ${bad.join(', ')})`,
              );
            } else {
              const rendered = await renderCrop(spec, { region, ink: body, pad: 1 }, ctx.id);
              crop = rendered.ref;
              src = 'crop';
              contextCrop.set(ctx.id, rendered.ref);
              contextHtml.set(
                ctx.id,
                `<figure class="figure"><img class="crop" data-crop="${escapeHtml(ctx.id)}" alt="${escapeHtml(spec.alt)}" width="${px(region.x1 - region.x0)}" src="${rendered.dataUrl}"></figure>`,
              );
            }
          }
        }
      } else if (ctx.status === 'reconstructed' && ctx.paragraphs) {
        contextHtml.set(ctx.id, ctx.paragraphs.map((p) => `<p>${inlineHtml(p)}</p>`).join('\n'));
        src = 'auto';
      }
      if (blocked.length) contextBlocked.set(ctx.id, blocked);
      manifestContexts.push({
        id: ctx.id,
        kind: ctx.kind,
        page: ctx.page,
        role: ctx.role,
        scope: ctx.scope,
        source: src,
        reasons: ctx.reasons,
        area: rectOf(sc.area),
        crop,
        mergedInto,
        blocked,
      });
    }

    // 2) Otázky.
    const ir: CleanDocument = {
      schemaVersion: 1,
      testId,
      sections: clean.sections.map((s, i) => ({
        id: SECTION_IDS[i] ?? `oddil-${i + 1}`,
        title: s.name ? s.name.charAt(0).toUpperCase() + s.name.slice(1) : `Oddíl ${i + 1}`,
        order: i + 1,
      })),
      questions: [],
    };
    const htmls = new Map<string, string>();
    const manifestQuestions: Manifest['questions'] = [];
    const blockedList: BridgeResult['blocked'] = [];
    const capped: string[] = [];
    let textOnly = 0;
    let withCrops = 0;
    let cropCount = 0;

    for (const q of clean.questions) {
      const parsed = structure.questions.find((p) => p.number === q.number)!;
      const base = {
        id: q.id,
        number: q.number,
        page: q.page,
        reasons: q.reasons as string[],
        area: rectOf(parsed.box),
      };
      const block = (raw: string[]) => {
        // Důvod nikdy nepojmenuje písmeno možnosti: překážka (tučné písmo, rámeček) by jinak
        // v logu a sestavách prozradila, která možnost je označená.
        const reasons = raw.map((r) => r.replace(/ ?možnost\p{L}* [A-H]\b/gu, ' možnost'));
        blockedList.push({ number: q.number, reasons });
        manifestQuestions.push({
          ...base,
          status: 'missing',
          blocked: reasons,
          usesCrops: false,
          contextIds: [],
          crops: [],
          htmlFile: null,
          pngFile: null,
        });
      };

      // Kontexty otázky (nadpisy sloupců se vkládají do zadání nad tabulku).
      const headingCtx = q.contextIds.find(
        (id) => clean.contexts.find((c) => c.id === id)?.role === 'column-headings',
      );
      const shownCtx = q.contextIds.filter((id) => id !== headingCtx);
      const ctxParts: Array<{ id: string; html: string }> = [];
      const ctxProblems: string[] = [];
      for (const id of shownCtx) {
        const ctx = clean.contexts.find((c) => c.id === id);
        if (!ctx || !CONTEXT_KINDS.includes(ctx.kind)) {
          ctxProblems.push(`neznámý nebo nepoužitelný kontext ${id}`);
          continue;
        }
        const html = contextHtml.get(id);
        if (html === undefined)
          ctxProblems.push(
            `kontext ${id} se nepodařilo zobrazit (${(contextBlocked.get(id) ?? ctx.reasons).join(', ')})`,
          );
        else ctxParts.push({ id, html });
      }
      if (ctxProblems.length) {
        block(ctxProblems);
        continue;
      }

      const needsCrops = q.status === 'manual';
      let stemHtml: string[];
      let stemPlain: string[];
      let groups: RenderGroup[];
      let optionPlain: Map<string, string>;
      const rendered: Rendered[] = [];

      if (!needsCrops) {
        stemHtml = parsed.clean.stem.map((p) => `<p class="stem">${inlineHtml(p)}</p>`);
        stemPlain = parsed.clean.stem.map(plainOf);
        groups = parsed.clean.groups.map((g, i) => ({
          id: `g${i + 1}`,
          heading: g.heading ? inlineHtml(g.heading) : null,
          options: g.options.map((o) => ({
            label: o.label,
            html: inlineHtml(o.inlines),
          })),
        }));
        optionPlain = new Map(
          parsed.clean.groups.flatMap((g) => g.options.map((o) => [o.label, o.text])),
        );
        if (headingCtx) {
          stemHtml.unshift('<div class="block cols"><b>vlevo</b><b>vpravo</b></div>');
        }
      } else {
        const unsupported = parsed.ownReasons.filter((r) => !CROPPABLE.has(r));
        if (unsupported.length) {
          block(unsupported.map((r) => `důvod ${r} se výřezem neřeší`));
          continue;
        }
        if (parsed.clean.groups.length > 1) {
          block(['dvě skupiny možností s výřezem (nadpisy skupin se neumí převést)']);
          continue;
        }
        const page = layout.pages[q.page - 1]!;
        const ink = await gridOf(q.page);
        const plan: QuestionPlan = planQuestion(page, ink, parsed.box, `Otázka ${q.number}`);
        if (plan.problems.length) {
          block(plan.problems);
          continue;
        }
        // Přesné hranice výřezů: zadání jednotlivě, možnosti společně (stejný okraj a odsazení).
        const stemSpecs = plan.stem.flatMap((u) => (u.kind === 'crop' ? [u.crop] : []));
        const stemGeo = finalizeCrops(ink, stemSpecs, { common: false });
        const optSpecs = plan.optionCrops?.flat() ?? [];
        // Možnosti s tučným výrazem se kreslí znovu z dat PDF (všechny možnosti stejně).
        const redrawnSet = optSpecs.length > 0 && optSpecs.every((s) => s.redraw);
        let optGeo: Array<(CropGeometry & { redrawn?: RedrawGeometry }) | { problem: string }>;
        const redrawAll = async () => {
          const canvases = [];
          for (const s of optSpecs)
            canvases.push({
              img: await renderer.redraw(s.redraw!.spec, s.redraw!.canvas),
              canvas: s.redraw!.canvas,
            });
          return cutRedrawn(canvases, CROP_SCALE, PAD).map((g) =>
            'problem' in g ? g : { region: g.region, ink: g.ink, pad: PAD, redrawn: g },
          );
        };
        if (redrawnSet) optGeo = await redrawAll();
        else {
          optGeo = finalizeCrops(ink, optSpecs, { common: true });
          // Stejný znak silnější jen v některé možnosti (viz `glyphWeight.ts`): kreslí se znovu všechny.
          const geos = optGeo.flatMap((g) => ('problem' in g ? [] : [g]));
          if (geos.length === optSpecs.length && optSpecs.every((s) => s.redrawFallback)) {
            const images: GlyphImage[] = [];
            for (const [i, s] of optSpecs.entries()) {
              const { region } = geos[i]!;
              const png = await renderer.crop({ page: s.page, ...region }, s.masks);
              const runs = (s.glyphRuns ?? []).map((r) => ({
                str: r.str,
                x: r.x,
                w: r.w,
                y0: r.y - 0.22 * r.size,
                y1: r.y + 0.89 * r.size,
              }));
              images.push({ img: decodePng(png), region, runs });
            }
            if (unevenGlyphs(images).length > 0) {
              for (const s of optSpecs) s.redraw = s.redrawFallback;
              optGeo = await redrawAll();
            }
          }
        }
        const geoProblems = [...stemGeo, ...optGeo].flatMap((g) =>
          'problem' in g ? [g.problem] : [],
        );
        if (optSpecs.some((s) => s.bold))
          geoProblems.push('výřez možnosti obsahuje tučné písmo (možné označení odpovědi)');
        if (geoProblems.length) {
          block(geoProblems);
          continue;
        }
        let si = 0;
        const stemIds = new Map<CropSpec, string>();
        for (const u of plan.stem) if (u.kind === 'crop') stemIds.set(u.crop, `${q.id}:s${si++}`);
        const renderedByStem = new Map<CropSpec, Rendered>();
        for (let i = 0; i < stemSpecs.length; i++) {
          const r = await renderCrop(
            stemSpecs[i]!,
            stemGeo[i] as CropGeometry,
            stemIds.get(stemSpecs[i]!)!,
          );
          renderedByStem.set(stemSpecs[i]!, r);
          rendered.push(r);
        }
        const renderedOpt = new Map<string, Rendered>();
        for (let i = 0; i < optSpecs.length; i++) {
          const s = optSpecs[i]! as CropSpec & { label: string };
          const r = await renderCrop(s, optGeo[i] as CropGeometry, `${q.id}:${s.group}-${s.label}`);
          renderedOpt.set(`${s.group}-${s.label}`, r);
          rendered.push(r);
        }

        // Text ve výřezech má být stejně velký jako okolní text (viz `cropSize.ts`).
        const fontPt = bodyFontSize(
          page.runs.filter(
            (r) =>
              r.x >= parsed.box.x0 &&
              r.x < parsed.box.x1 &&
              r.y >= parsed.box.y0 &&
              r.y <= parsed.box.y1,
          ),
        );
        const widthOf = (r: Rendered) => r.ref.region.x1 - r.ref.region.x0;
        const stemScale = cropScale(
          fontPt,
          [...renderedByStem.values()].map(widthOf),
          STEM_WIDTH_PX,
        );
        // Jedno měřítko pro všechny možnosti otázky.
        const optionScale = cropScale(
          fontPt,
          [...renderedOpt.values()].map(widthOf),
          OPTION_WIDTH_PX,
        );
        if (renderedByStem.size && stemScale.capped) capped.push(`${q.number} (zadání)`);
        if (renderedOpt.size && optionScale.capped) capped.push(`${q.number} (možnosti)`);

        stemHtml = [];
        stemPlain = [];
        let headingsDone = !headingCtx;
        const lastTableIndex = plan.stem.reduce(
          (acc, u, i) => (u.kind === 'crop' && u.crop.table ? i : acc),
          -1,
        );
        // Nadpisy „vlevo“ a „vpravo“ patří nad tabulku: poslední výřez označený jako tabulka, jinak
        // poslední výřez přes (téměř) celou šířku sloupce, jinak první výřez.
        const colWidth = parsed.box.x1 - parsed.box.x0;
        const lastWideIndex = plan.stem.reduce(
          (acc, u, i) =>
            u.kind === 'crop' && u.crop.roi.x1 - u.crop.roi.x0 >= 0.85 * colWidth ? i : acc,
          -1,
        );
        const headingsAt =
          lastTableIndex >= 0
            ? lastTableIndex
            : lastWideIndex >= 0
              ? lastWideIndex
              : plan.stem.findIndex((u) => u.kind === 'crop');
        plan.stem.forEach((u, i) => {
          if (u.kind === 'text') {
            const style = [
              u.align === 'center' ? 'text-align:center' : '',
              u.indent > 0 ? `margin-left:${px(u.indent)}px` : '',
            ]
              .filter(Boolean)
              .join(';');
            stemHtml.push(
              `<p class="stem"${style ? ` style="${style}"` : ''}>${inlineHtml(u.paragraph)}</p>`,
            );
            stemPlain.push(plainOf(u.paragraph));
            return;
          }
          const r = renderedByStem.get(u.crop)!;
          const w = size(widthOf(r) * stemScale.pxPerPt);
          const offset = Math.max(0, r.ref.region.x0 - plan.textLeft) * stemScale.pxPerPt;
          const left = size(Math.max(0, Math.min(offset, STEM_WIDTH_PX - w)));
          if (!headingsDone && i === headingsAt) {
            stemHtml.push(
              `<div class="block cols" style="width:${w}px;margin-left:${left}px"><b>vlevo</b><b>vpravo</b></div>`,
            );
            headingsDone = true;
          }
          stemHtml.push(
            `<figure class="figure"><img class="crop" data-crop="${escapeHtml(r.ref.id)}" alt="${escapeHtml(u.crop.alt)}" style="width:${w}px;margin-left:${left}px" src="${r.dataUrl}"></figure>`,
          );
        });
        if (!headingsDone)
          stemHtml.unshift('<div class="block cols"><b>vlevo</b><b>vpravo</b></div>');

        optionPlain = new Map();
        if (plan.optionCrops) {
          groups = plan.optionCrops.map((g, gi) => ({
            id: `g${gi + 1}`,
            heading: null,
            options: g.map((s) => {
              const r = renderedOpt.get(`${s.group}-${s.label}`)!;
              optionPlain.set(s.label, '');
              return {
                label: s.label,
                html: `<img class="crop opt" data-crop="${escapeHtml(r.ref.id)}" alt="${escapeHtml(s.alt)}" style="width:${size(widthOf(r) * optionScale.pxPerPt)}px" src="${r.dataUrl}">`,
              };
            }),
          }));
        } else {
          groups = parsed.clean.groups.map((g, i) => ({
            id: `g${i + 1}`,
            heading: g.heading ? inlineHtml(g.heading) : null,
            options: g.options.map((o) => ({ label: o.label, html: inlineHtml(o.inlines) })),
          }));
          optionPlain = new Map(
            parsed.clean.groups.flatMap((g) => g.options.map((o) => [o.label, o.text])),
          );
        }
      }

      if (needsCrops) withCrops++;
      else textOnly++;
      cropCount += rendered.length;
      const labels = groups.flatMap((g) => g.options.map((o) => o.label));
      ir.questions.push({
        id: q.id,
        sectionId:
          ir.sections[clean.sections.findIndex((s) => s.questionNumbers.includes(q.number))]?.id ??
          ir.sections[0]!.id,
        order: q.number,
        stem: stemPlain.length ? stemPlain : ['(zadání)'],
        options: labels.map((label) => ({
          label: label as never,
          text: optionPlain.get(label) ?? '',
        })),
        ...(groups.length > 1
          ? {
              groups: groups.map((g) => ({
                id: g.id,
                options: g.options.map((o) => o.label as never),
              })),
            }
          : {}),
      });
      // Jednotná tloušťka zlomkových čar ve vzorcích psaných jako MathML (jen text z rozboru).
      const html = composeQuestionHtml({ contexts: ctxParts, stem: stemHtml, groups }).replace(
        /<mfrac>/g,
        '<mfrac linethickness="1px">',
      );
      htmls.set(q.id, html);
      manifestQuestions.push({
        ...base,
        status: 'rendered',
        blocked: [],
        usesCrops: needsCrops,
        contextIds: ctxParts.map((c) => c.id),
        crops: rendered.map((r) => r.ref),
        htmlFile: `render/html/${q.id}.html`,
        pngFile: `questions/${q.id}.png`,
      });
    }
    cleanDocumentSchema.parse(ir);

    // 3) Zápis a vykreslení obrázků.
    const paths = workPaths(options.workRoot, testId);
    await mkdir(paths.dir, { recursive: true });
    await rm(paths.questionsDir, { recursive: true, force: true });
    await mkdir(paths.questionsDir, { recursive: true });
    await rm(join(paths.dir, 'render'), { recursive: true, force: true });
    await mkdir(join(paths.dir, 'render', 'html'), { recursive: true });
    await writeFile(paths.ir, `${JSON.stringify(ir, null, 2)}\n`, 'utf8');
    await writeFile(
      paths.meta,
      `${JSON.stringify(
        {
          schemaVersion: 1,
          ...options.meta,
          // Dokud uživatel obsah i metadata sám neověří, test se nespouští (stav „Připravuje se“).
          verified: false,
          timeLimits: Object.fromEntries(
            ir.sections.flatMap((s) =>
              s.id in SECTION_TIME_LIMITS ? [[s.id, SECTION_TIME_LIMITS[s.id]]] : [],
            ),
          ),
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
    const manifest: Manifest = {
      schemaVersion: 2,
      testId,
      pdfFile: options.meta.source,
      pdfSha256: layout.source.sha256,
      contexts: manifestContexts,
      questions: manifestQuestions.sort((a, b) => a.number - b.number),
    };
    await writeFile(
      join(paths.dir, 'render', 'manifest.json'),
      `${JSON.stringify(manifest, null, 2)}\n`,
      'utf8',
    );
    const browser = await launchBrowser();
    try {
      for (const [id, html] of htmls) {
        await writeFile(join(paths.dir, 'render', 'html', `${id}.html`), html, 'utf8');
        // Nová stránka pro každou otázku: rastr zmenšených výřezů nezávisí na předchozích otázkách.
        const page = await browser.newPage({
          deviceScaleFactor: 2,
          viewport: { width: 800, height: 600 },
        });
        await page.setContent(html);
        await snapshot(page, join(paths.questionsDir, `${id}.png`));
        await page.close();
      }
    } finally {
      await browser.close();
    }
    return {
      questions: ir.questions.length,
      textOnly,
      withCrops,
      blocked: blockedList.sort((a, b) => a.number - b.number),
      crops: cropCount + contextCrop.size,
      notes: [
        'Metadata: `verified` je false; časové limity podle scioexams.com, bodování není doloženo.',
        ...(capped.length
          ? [`Výřezy zmenšené kvůli šířce (text menší než okolní): ${capped.join(', ')}.`]
          : []),
      ],
    };
  } finally {
    await renderer.close();
  }
}
