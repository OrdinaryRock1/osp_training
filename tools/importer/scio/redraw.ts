import type { Page } from 'playwright-core';
import { encodePng, type Img } from './verify/pixels';

/**
 * Výrazy možností se vykreslují znovu z dat PDF (znaky, kurzíva, poloha, zlomkové čáry), když
 * zdrojový výřez nejde použít, protože výraz některé možnosti je tučný (označení odpovědi). Všechny
 * možnosti jedné otázky se kreslí stejným způsobem: stejné netučné patkové písmo, bez rámečku.
 * Tento modul nezná pdf.js; kreslí se v prohlížeči na plátno (stejný kód používá most i kontrola).
 */

export interface RedrawRun {
  str: string;
  /** Počátek a účaří běhu (body PDF, y nahoru). */
  x: number;
  y: number;
  /** Šířka běhu podle PDF: písmo se do ní vodorovně roztáhne, aby poloha znaků seděla. */
  w: number;
  size: number;
  italic: boolean;
}
export interface RedrawRule {
  orientation: 'h' | 'v';
  at: number;
  from: number;
  to: number;
  /** Tloušťka čáry v bodech. */
  t: number;
}
export interface RedrawSpec {
  runs: RedrawRun[];
  rules: RedrawRule[];
}
export interface Box4 {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export const REDRAW_FONT = '"Times New Roman", Times, "Liberation Serif", serif';
/** Pixel je inkoust, je-li tmavší (stejná mez jako u stránky). */
export const REDRAW_INK = 215;

/** Kód běžící v prohlížeči (jako text, aby jej tsx/esbuild nepřepsal). */
const BROWSER_SRC = `(arg) => {
  const { spec, canvas, scale, font } = arg;
  const W = Math.ceil((canvas.x1 - canvas.x0) * scale);
  const H = Math.ceil((canvas.y1 - canvas.y0) * scale);
  const el = document.createElement('canvas');
  el.width = W; el.height = H;
  const ctx = el.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#000000'; ctx.textBaseline = 'alphabetic';
  for (const r of spec.runs) {
    if (!r.str.trim()) continue;
    ctx.font = (r.italic ? 'italic ' : '') + (r.size * scale) + 'px ' + font;
    const m = ctx.measureText(r.str).width;
    ctx.save();
    ctx.translate((r.x - canvas.x0) * scale, (canvas.y1 - r.y) * scale);
    const k = m > 0 && r.w > 0 ? (r.w * scale) / m : 1;
    ctx.scale(k > 0.6 && k < 1.6 ? k : 1, 1);
    ctx.fillText(r.str, 0, 0);
    ctx.restore();
  }
  for (const r of spec.rules) {
    const th = Math.max(r.t * scale, 1);
    if (r.orientation === 'h')
      ctx.fillRect((r.from - canvas.x0) * scale, (canvas.y1 - r.at) * scale - th / 2, (r.to - r.from) * scale, th);
    else
      ctx.fillRect((r.at - canvas.x0) * scale - th / 2, (canvas.y1 - r.to) * scale, th, (r.to - r.from) * scale);
  }
  const d = ctx.getImageData(0, 0, W, H).data;
  const g = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) g[i] = Math.round(0.299 * d[4 * i] + 0.587 * d[4 * i + 1] + 0.114 * d[4 * i + 2]);
  let bin = '';
  for (let i = 0; i < g.length; i += 8192) bin += String.fromCharCode.apply(null, g.subarray(i, i + 8192));
  return { width: W, height: H, b64: btoa(bin) };
}`;

/** Vykreslí oblast (celé plátno) v odstínech šedi. */
export async function drawGray(
  page: Page,
  spec: RedrawSpec,
  canvas: Box4,
  scale: number,
): Promise<Img> {
  const r = (await page.evaluate(
    `(${BROWSER_SRC})(${JSON.stringify({ spec, canvas, scale, font: REDRAW_FONT })})`,
  )) as {
    width: number;
    height: number;
    b64: string;
  };
  return { width: r.width, height: r.height, data: new Uint8Array(Buffer.from(r.b64, 'base64')) };
}

export interface InkBox {
  x0: number;
  y0: number;
  /** Včetně (poslední pixel s inkoustem). */
  x1: number;
  y1: number;
}

export function inkBoxOf(img: Img): InkBox | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++)
      if (img.data[y * img.width + x]! < REDRAW_INK) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

/** Pixelový výřez s doplněním bílou, sahá-li mimo obrázek. */
export function cutPx(img: Img, x0: number, y0: number, w: number, h: number): Img {
  const data = new Uint8Array(w * h).fill(255);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const sx = x0 + x;
      const sy = y0 + y;
      if (sx >= 0 && sy >= 0 && sx < img.width && sy < img.height)
        data[y * w + x] = img.data[sy * img.width + sx]!;
    }
  return { width: w, height: h, data };
}

export interface RedrawGeometry {
  png: Buffer;
  img: Img;
  /** Počátek výřezu v pixelech plátna a velikost. */
  cropPx: { x0: number; y0: number; w: number; h: number };
  /** Skutečně vyříznutá oblast (obsah + okraj) a ohraničení obsahu v bodech PDF. */
  region: Box4;
  ink: Box4;
}

/**
 * Z vykreslených pláten všech možností jedné otázky vyřízne výřezy: stejný okraj a společný levý
 * okraj (všechny plátna mají společný počátek), takže měřítko, odsazení i zarovnání jsou shodné.
 */
export function cutRedrawn(
  canvases: Array<{ img: Img; canvas: Box4 }>,
  scale: number,
  padPt: number,
): Array<RedrawGeometry | { problem: string }> {
  const boxes = canvases.map((c) => inkBoxOf(c.img));
  const pad = Math.round(padPt * scale);
  const left = Math.min(...boxes.filter((b): b is InkBox => !!b).map((b) => b.x0));
  return canvases.map((c, i) => {
    const b = boxes[i];
    if (!b) return { problem: 'vykreslený výraz možnosti je prázdný' };
    const x0 = left - pad;
    const y0 = b.y0 - pad;
    const w = b.x1 + 1 + pad - x0;
    const h = b.y1 + 1 + pad - y0;
    const img = cutPx(c.img, x0, y0, w, h);
    const toX = (px: number) => c.canvas.x0 + px / scale;
    const toY = (px: number) => c.canvas.y1 - px / scale;
    return {
      png: encodePng(img),
      img,
      cropPx: { x0, y0, w, h },
      region: { x0: toX(x0), x1: toX(x0 + w), y0: toY(y0 + h), y1: toY(y0) },
      ink: { x0: toX(b.x0), x1: toX(b.x1 + 1), y0: toY(b.y1 + 1), y1: toY(b.y0) },
    };
  });
}
