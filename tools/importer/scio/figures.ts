import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import type { Browser, Page } from 'playwright-core';
import { launchBrowser } from '../render';
import { drawGray, type Box4, type RedrawSpec } from './redraw';
import type { Img } from './verify/pixels';

/**
 * Oblast stránky PDF v bodech PDF (počátek vlevo dole, jako v `layout.ts`). Smí se použít jen
 * pro oblasti bez označení správné odpovědi; hranice i rámečky určuje `crops.ts`.
 */
export interface FigureRegion {
  page: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Obdélník v bodech PDF (počátek vlevo dole). */
export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Stránka v odstínech šedi; počátek vlevo nahoře, 1 bod PDF = `scale` pixelů. */
export interface GrayPage {
  page: number;
  scale: number;
  width: number;
  height: number;
  gray: Uint8Array;
}

/** Měřítko vykreslení výřezů (3 = 216 dpi); kontrola stránky z Poppleru používá totéž. */
export const CROP_SCALE = 3;

/**
 * Vykresluje stránky PDF přes pdf.js v nainstalovaném Edge/Chrome. Slouží importéru: hranice
 * výřezů se určují z pixelů stránky a výřez se vyřezává ze stejného vykreslení.
 */
export class PdfRenderer {
  private constructor(
    private readonly browser: Browser,
    private readonly page: Page,
    private readonly server: Server,
  ) {}

  static async open(pdfPath: string): Promise<PdfRenderer> {
    const require = createRequire(import.meta.url);
    const pdfjsDir = join(dirname(require.resolve('pdfjs-dist/package.json')), 'build');
    const pdf = readFileSync(resolve(pdfPath));
    const server = createServer((req, res) => {
      const url = decodeURIComponent((req.url ?? '/').split('?')[0]!);
      try {
        if (url === '/') {
          res.writeHead(200, { 'content-type': 'text/html' }).end('<canvas id="c"></canvas>');
        } else if (url === '/pdf') {
          res.writeHead(200, { 'content-type': 'application/pdf' }).end(pdf);
        } else if (/^\/pdf(\.worker)?\.min\.mjs$/.test(url)) {
          res
            .writeHead(200, { 'content-type': 'text/javascript' })
            .end(readFileSync(join(pdfjsDir, url.slice(1))));
        } else res.writeHead(404).end();
      } catch {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    const port = (server.address() as AddressInfo).port;
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage();
      await page.goto(`http://127.0.0.1:${port}/`);
      await page.evaluate(async () => {
        const w = window as unknown as Record<string, unknown>;
        // `new Function`: přeložený `import()` (Vitest, tsx) by v prohlížeči neexistoval.
        const load = new Function('s', 'return import(s)') as (s: string) => Promise<{
          GlobalWorkerOptions: { workerSrc: string };
          getDocument: (o: { url: string }) => { promise: Promise<unknown> };
        }>;
        const m = await load('/pdf.min.mjs');
        m.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
        w.__doc = await m.getDocument({ url: '/pdf' }).promise;
      });
      return new PdfRenderer(browser, page, server);
    } catch (error) {
      await browser.close();
      server.close();
      throw error;
    }
  }

  private readonly grayCache = new Map<string, GrayPage>();

  /** Vykreslí výraz znovu z dat PDF (netučně, bez rámečku); viz `redraw.ts`. */
  redraw(spec: RedrawSpec, canvas: Box4, scale = CROP_SCALE): Promise<Img> {
    return drawGray(this.page, spec, canvas, scale);
  }

  /** Celá stránka v odstínech šedi (bílé pozadí). */
  async gray(pageNumber: number, scale = CROP_SCALE): Promise<GrayPage> {
    const key = `${pageNumber}@${scale}`;
    const cached = this.grayCache.get(key);
    if (cached) return cached;
    const r = await this.page.evaluate(
      async ([n, scale]) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const doc = (window as unknown as { __doc: any }).__doc;
        const p = await doc.getPage(n);
        const vp = p.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(vp.width);
        canvas.height = Math.round(vp.height);
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await p.render({ canvasContext: ctx, viewport: vp }).promise;
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        const gray = new Uint8Array(canvas.width * canvas.height);
        for (let i = 0; i < gray.length; i++) {
          gray[i] = Math.round(
            0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!,
          );
        }
        let binary = '';
        for (let i = 0; i < gray.length; i += 0x8000)
          binary += String.fromCharCode(...gray.subarray(i, i + 0x8000));
        return { width: canvas.width, height: canvas.height, b64: btoa(binary) };
      },
      [pageNumber, scale] as const,
    );
    const out: GrayPage = {
      page: pageNumber,
      scale,
      width: r.width,
      height: r.height,
      gray: new Uint8Array(Buffer.from(r.b64, 'base64')),
    };
    this.grayCache.set(key, out);
    return out;
  }

  /**
   * PNG výřezu oblasti stránky. `masks` jsou obdélníky (např. hrany rámečku odpovědi), které se
   * ve výřezu zabílí; používají se jen pro tenké čáry, které nepatří k obsahu.
   */
  async crop(region: FigureRegion, masks: Rect[] = [], scale = CROP_SCALE): Promise<Buffer> {
    const url = await this.page.evaluate(
      async ([r, masks, scale]) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const doc = (window as unknown as { __doc: any }).__doc;
        const p = await doc.getPage(r.page);
        const vp = p.getViewport({ scale });
        const full = document.createElement('canvas');
        full.width = Math.round(vp.width);
        full.height = Math.round(vp.height);
        const fctx = full.getContext('2d')!;
        fctx.fillStyle = '#fff';
        fctx.fillRect(0, 0, full.width, full.height);
        await p.render({ canvasContext: fctx, viewport: vp }).promise;
        const x = Math.round(r.x0 * scale);
        const y = Math.round(vp.height - r.y1 * scale);
        const w = Math.round((r.x1 - r.x0) * scale);
        const h = Math.round((r.y1 - r.y0) * scale);
        const crop = document.createElement('canvas');
        crop.width = w;
        crop.height = h;
        const ctx = crop.getContext('2d')!;
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(full, x, y, w, h, 0, 0, w, h);
        ctx.fillStyle = '#fff';
        for (const m of masks) {
          const mx = Math.floor(m.x0 * scale) - x;
          const my = Math.floor(vp.height - m.y1 * scale) - y;
          const mw = Math.ceil(m.x1 * scale) - Math.floor(m.x0 * scale);
          const mh = Math.ceil(vp.height - m.y0 * scale) - Math.floor(vp.height - m.y1 * scale);
          ctx.fillRect(mx, my, mw, mh);
        }
        return crop.toDataURL('image/png');
      },
      [region, masks, scale] as const,
    );
    return Buffer.from(url.split(',')[1]!, 'base64');
  }

  async close(): Promise<void> {
    await this.browser.close();
    this.server.close();
  }
}

/** Zpětně kompatibilní jednorázové výřezy bez masek. */
export async function cropFigures(
  pdfPath: string,
  regions: FigureRegion[],
  scale = CROP_SCALE,
): Promise<Buffer[]> {
  if (regions.length === 0) return [];
  const renderer = await PdfRenderer.open(pdfPath);
  try {
    const out: Buffer[] = [];
    for (const r of regions) out.push(await renderer.crop(r, [], scale));
    return out;
  } finally {
    await renderer.close();
  }
}
