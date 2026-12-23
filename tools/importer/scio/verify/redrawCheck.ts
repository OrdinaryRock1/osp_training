import { charSpans } from '../charSpans';
import { cutPx, type Box4, type RedrawSpec } from '../redraw';
import type { Finding } from './checks';
import type { CropRef } from './manifest';
import { cutRegion, type Img } from './pixels';
import type { Gray, PPage, PWord } from './poppler';
import { canon, stripWs } from './source';

/**
 * Kontrola výrazů vykreslených znovu z dat PDF (místo výřezu stránky, když je výraz některé možnosti
 * tučný). Obrázek se porovnává se soupisem (znovu se vykreslí a musí být shodný pixel po pixelu) a
 * soupis se porovnává se zdrojem z Poppleru: znaky a jejich pořadí a rozložení (`pdftotext
 * -bbox-layout`), kurzíva (`pdftohtml -xml`), zlomkové čáry a cizí čáry (vykreslení `pdftoppm`).
 */

type DrawFn = (spec: RedrawSpec, canvas: Box4) => Promise<Img>;

const CLOSERS = /[|‖∣()[\]{}⌊⌋⌈⌉]/u;

interface Span {
  ch: string;
  cx: number;
  cy: number;
  italic: boolean;
}

/** Znaky soupisu se středy v souřadnicích Poppleru (y dolů). */
function specChars(spec: RedrawSpec, pageHeight: number): Span[] {
  const out: Span[] = [];
  for (const r of spec.runs) {
    const spans = charSpans(r.str, r.x, r.w, r.size);
    [...r.str].forEach((ch, i) => {
      if (/\s/u.test(ch)) return;
      const s = spans[i]!;
      out.push({
        ch,
        cx: (s.x0 + s.x1) / 2,
        cy: pageHeight - (r.y + 0.3 * r.size),
        italic: r.italic,
      });
    });
  }
  return out;
}

const centerOf = (w: PWord) => ({ x: (w.x0 + w.x1) / 2, y: (w.y0 + w.y1) / 2 });

/** Souvislé tmavé úseky (vodorovné, nebo svislé) dané nejmenší délky v pixelech. */
function lineRuns(
  img: Img,
  horizontal: boolean,
  minLen: number,
  maxThick: number,
): Array<{ a0: number; a1: number; at: number }> {
  const dark = (x: number, y: number) => img.data[y * img.width + x]! < 140;
  const major = horizontal ? img.height : img.width;
  const minor = horizontal ? img.width : img.height;
  const found: Array<{ a0: number; a1: number; at0: number; at1: number }> = [];
  for (let at = 0; at < major; at++) {
    let start = -1;
    for (let v = 0; v <= minor; v++) {
      const on = v < minor && (horizontal ? dark(v, at) : dark(at, v));
      if (on && start < 0) start = v;
      if (!on && start >= 0) {
        if (v - start >= minLen) {
          const prev = found.find(
            (f) => f.at1 === at - 1 && Math.abs(f.a0 - start) <= 2 && Math.abs(f.a1 - (v - 1)) <= 2,
          );
          if (prev) prev.at1 = at;
          else found.push({ a0: start, a1: v - 1, at0: at, at1: at });
        }
        start = -1;
      }
    }
  }
  return found
    .filter((f) => f.at1 - f.at0 + 1 <= maxThick)
    .map((f) => ({ a0: f.a0, a1: f.a1, at: (f.at0 + f.at1) / 2 }));
}

export async function checkRedraw(
  crop: CropRef,
  opts: {
    page: PPage;
    gray: Gray;
    ours: Img | null;
    draw: DrawFn | null;
  },
): Promise<Finding[]> {
  const out: Finding[] = [];
  const fail = (check: string, message: string) =>
    out.push({ check, level: 'FAIL', message: `Výřez „${crop.alt}“: ${message}` });
  const review = (check: string, message: string) =>
    out.push({ check, level: 'REVIEW', message: `Výřez „${crop.alt}“: ${message}` });
  const spec = crop.redraw!;
  const { page, gray, ours, draw } = opts;
  const scale = crop.scale;

  // 1) obrázek = nové vykreslení soupisu
  if (!ours) {
    fail('png', 'obrázek výřezu není v HTML otázky.');
    return out;
  }
  if (ours.width !== crop.widthPx || ours.height !== crop.heightPx)
    fail(
      'crop-scale',
      `rozměr obrázku (${ours.width}×${ours.height} px) neodpovídá soupisu (${crop.widthPx}×${crop.heightPx} px).`,
    );
  if (!draw) review('redraw-png', 'vykreslení soupisu nebylo k dispozici, obrázek nelze ověřit.');
  else {
    const full = await draw({ runs: spec.runs, rules: spec.rules }, spec.canvas);
    const again = cutPx(full, spec.cropPx.x0, spec.cropPx.y0, crop.widthPx, crop.heightPx);
    let differ = 0;
    if (again.width !== ours.width || again.height !== ours.height) differ = -1;
    else
      for (let i = 0; i < again.data.length; i++) {
        if (again.data[i] !== ours.data[i]) differ++;
      }
    if (differ !== 0)
      fail(
        'redraw-png',
        'obrázek neodpovídá vykreslení soupisu znaků a čar (jiný obsah nebo poloha).',
      );
    const x0 = spec.canvas.x0 + spec.cropPx.x0 / scale;
    const y1 = spec.canvas.y1 - spec.cropPx.y0 / scale;
    if (Math.abs(x0 - crop.region.x0) > 0.02 || Math.abs(y1 - crop.region.y1) > 0.02)
      fail('redraw-png', 'oblast výřezu neodpovídá poloze obrázku na plátně.');
  }

  // 2) znaky, pořadí a rozložení proti slovům z Poppleru
  const top = {
    x0: crop.region.x0,
    x1: crop.region.x1,
    y0: page.height - crop.region.y1,
    y1: page.height - crop.region.y0,
  };
  const inRegion = (p: { x: number; y: number }) =>
    p.x >= top.x0 && p.x <= top.x1 && p.y >= top.y0 && p.y <= top.y1;
  const words = page.words.filter((w) => w.text.trim() !== '' && inRegion(centerOf(w)));
  const chars = specChars(spec, page.height);
  const assigned = new Map<PWord, Span[]>();
  for (const c of chars) {
    const hit = words
      .filter(
        (w) => c.cx >= w.x0 - 0.5 && c.cx <= w.x1 + 0.5 && c.cy >= w.y0 - 1 && c.cy <= w.y1 + 1,
      )
      .sort((a, b) => (a.x1 - a.x0) * (a.y1 - a.y0) - (b.x1 - b.x0) * (b.y1 - b.y0))[0];
    if (!hit) {
      fail('redraw-layout', `znak „${c.ch}“ nemá ve zdroji na tomto místě protějšek.`);
      continue;
    }
    assigned.set(hit, [...(assigned.get(hit) ?? []), c]);
  }
  for (const w of words) {
    const mine = (assigned.get(w) ?? []).sort((a, b) => a.cx - b.cx);
    const got = stripWs(mine.map((m) => m.ch).join(''));
    const want = stripWs(w.text);
    if (got !== want)
      fail(
        'redraw-chars',
        `znaky nebo jejich pořadí se liší od zdroje (zdroj „${w.text.slice(0, 24)}“, obrázek „${got.slice(0, 24)}“).`,
      );
  }

  // 3) kurzíva proti pdftohtml
  const srcItalic = page.segments
    .filter((s) => s.italic && inRegion({ x: (s.x0 + s.x1) / 2, y: (s.y0 + s.y1) / 2 }))
    .flatMap((s) => [...stripWs(s.text)])
    .sort()
    .join('');
  const ourItalic = chars
    .filter((c) => c.italic)
    .flatMap((c) => [...canon(c.ch)])
    .sort()
    .join('');
  if (srcItalic !== ourItalic)
    fail('redraw-italic', 'kurzíva se liší od zdroje (jiné znaky jsou kurzívou).');

  // 4) čáry: zlomkové čáry ze soupisu jsou ve zdroji a ve zdroji není jiná čára
  const theirs = cutRegion(gray, page.height, crop.region, crop.masks);
  const toX = (px: number) => crop.region.x0 + px / gray.scale;
  const toY = (py: number) => crop.region.y1 - py / gray.scale;
  const hs = spec.rules.filter((r) => r.orientation === 'h');
  const minRule = 6.5 * gray.scale;
  const horizontal = lineRuns(theirs, true, Math.round(minRule), 4);
  for (const r of hs) {
    const covered = lineRuns(theirs, true, Math.round(0.8 * (r.to - r.from) * gray.scale), 4).some(
      (l) =>
        Math.abs(toY(l.at) - r.at) <= 1.2 &&
        Math.abs(toX(l.a0) - r.from) <= 1.5 &&
        Math.abs(toX(l.a1 + 1) - r.to) <= 1.5,
    );
    if (!covered) fail('redraw-rule', 'zlomková čára ze soupisu není ve zdroji na tomto místě.');
  }
  for (const l of horizontal) {
    const known = hs.some(
      (r) =>
        Math.abs(toY(l.at) - r.at) <= 1.2 &&
        Math.abs(toX(l.a0) - r.from) <= 1.5 &&
        Math.abs(toX(l.a1 + 1) - r.to) <= 1.5,
    );
    if (!known)
      fail(
        'redraw-rule',
        'zdroj obsahuje vodorovnou čáru, která v soupisu chybí (zbytek rámečku?).',
      );
  }
  const hasCloser = spec.runs.some((r) => CLOSERS.test(r.str));
  if (!hasCloser) {
    const vertical = lineRuns(theirs, false, Math.round(8 * gray.scale), 4);
    if (vertical.length > 0)
      fail('redraw-rule', 'zdroj obsahuje svislou čáru, která není znakem (zbytek rámečku?).');
  }
  return out;
}

export type { DrawFn };
