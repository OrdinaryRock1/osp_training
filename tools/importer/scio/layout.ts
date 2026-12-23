import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

/**
 * Nízkoúrovňové čtení rozvržení PDF: text s fonty a pozicemi + grafika (vyplněné obdélníky,
 * čáry, obrázky) ve stránkovém souřadném systému PDF (osa y nahoru, jednotky bod).
 * Žádná interpretace obsahu, ta je v `structure.ts`.
 */

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface TextRun {
  str: string;
  x: number;
  y: number;
  /** Šířka běhu v bodech. */
  w: number;
  size: number;
  /** Jméno fontu bez předpony podmnožiny (např. `TimesNewRomanPS-BoldMT`). */
  font: string;
  bold: boolean;
  italic: boolean;
  symbol: boolean;
}

export interface FilledShape {
  box: Box;
  color: string;
  /** Pravoúhelník (jinak libovolný tvar, např. kruh grafu). */
  rect: boolean;
}

export interface StrokedSegment {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  width: number;
  dashed: boolean;
}

/**
 * Místo, kde pdf.js vložilo mezeru, ačkoli v obsahu PDF žádný znak mezery není (jen odstup mezi
 * dvěma úseky textu). Takové místo nese pouze odstup; mezeru tvoří až `needsSpace`, když je odstup
 * zřetelně větší než sazební vyrovnání.
 */
export interface SpaceBreak {
  /** Konec předchozího úseku textu (poslední znaky). */
  before: string;
  /** Začátek následujícího úseku textu (první znaky). */
  after: string;
  /** Odstup mezi úseky v násobcích velikosti písma. */
  gapEm: number;
  x: number;
  y: number;
  size: number;
}

export interface LayoutPage {
  page: number;
  width: number;
  height: number;
  runs: TextRun[];
  /** Mezery vložené pdf.js bez znaku mezery v PDF (vynechané z `runs`); jen pro kontrolu. */
  spaceBreaks?: SpaceBreak[];
  /** `failed`: znaky textu na stránce nešlo přiřadit k obsahu PDF, mezery pdf.js se ponechaly. */
  spaceAlignment?: 'ok' | 'failed';
  fills: FilledShape[];
  strokes: StrokedSegment[];
  images: Box[];
}

export interface LayoutDocument {
  source: { fileName: string; sha256: string; pages: number };
  info: {
    title: string | null;
    producer: string | null;
    creator: string | null;
    created: string | null;
  };
  pages: LayoutPage[];
}

/**
 * Symbolové písmo Wordu dává znaky v oblasti soukromého použití (U+F0xx = kód ve fontu Symbol).
 * Prohlížeč pro ně nemá glyf (zobrazil by se čtvereček), proto se známé znaky převádějí na
 * běžný Unicode. Neznámé zůstávají a kontrola (`scio:verify`) je nahlásí jako chybějící glyf.
 */
export const SYMBOL_PUA: Record<string, string> = {
  '\uf0b7': '•',
  '\uf02d': '−',
  '\uf0d7': '⋅',
  '\uf0b4': '×',
  '\uf0b1': '±',
  '\uf0a3': '≤',
  '\uf0b3': '≥',
  '\uf0b9': '≠',
  '\uf0ae': '→',
  '\uf02b': '+',
  '\uf03c': '<',
  '\uf03d': '=',
  '\uf03e': '>',
  '\uf070': 'π',
  '\uf028': '(',
  '\uf029': ')',
  '\uf02c': ',',
  '\uf02e': '.',
  '\uf02f': '/',
  ...Object.fromEntries(
    Array.from({ length: 10 }, (_, i) => [String.fromCharCode(0xf030 + i), String(i)]),
  ),
};
export const fromSymbolPrivateUse = (str: string) =>
  str.replace(/[\uf020-\uf0ff]/g, (c) => SYMBOL_PUA[c] ?? c);

const STANDARD_FONTS = fileURLToPath(
  new URL('../../../node_modules/pdfjs-dist/standard_fonts/', import.meta.url),
).replace(/\\/g, '/');

const OPS = pdfjs.OPS;
const FILL_OPS = new Set<number>([
  OPS.fill,
  OPS.eoFill,
  OPS.fillStroke,
  OPS.eoFillStroke,
  OPS.closeFillStroke,
  OPS.closeEOFillStroke,
]);
const STROKE_OPS = new Set<number>([
  OPS.stroke,
  OPS.closeStroke,
  OPS.fillStroke,
  OPS.eoFillStroke,
  OPS.closeFillStroke,
  OPS.closeEOFillStroke,
]);

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
/** CTM' = M × CTM (pořadí podle specifikace PDF). */
const multiply = (m: Matrix, c: Matrix): Matrix => [
  m[0] * c[0] + m[1] * c[2],
  m[0] * c[1] + m[1] * c[3],
  m[2] * c[0] + m[3] * c[2],
  m[2] * c[1] + m[3] * c[3],
  m[4] * c[0] + m[5] * c[2] + c[4],
  m[4] * c[1] + m[5] * c[3] + c[5],
];
const apply = (c: Matrix, x: number, y: number): [number, number] => [
  c[0] * x + c[2] * y + c[4],
  c[1] * x + c[3] * y + c[5],
];

const round = (n: number) => Math.round(n * 100) / 100;

function boxOf(points: Array<[number, number]>): Box {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return {
    x0: round(Math.min(...xs)),
    y0: round(Math.min(...ys)),
    x1: round(Math.max(...xs)),
    y1: round(Math.max(...ys)),
  };
}

function isAxisAlignedRect(points: Array<[number, number]>): boolean {
  // 4 body (nebo 5 s uzavřením), každá hrana vodorovná nebo svislá.
  const unique =
    points.length === 5 && points[0]![0] === points[4]![0] && points[0]![1] === points[4]![1]
      ? points.slice(0, 4)
      : points;
  if (unique.length !== 4) return false;
  for (let i = 0; i < 4; i++) {
    const a = unique[i]!;
    const b = unique[(i + 1) % 4]!;
    if (Math.abs(a[0] - b[0]) > 0.01 && Math.abs(a[1] - b[1]) > 0.01) return false;
  }
  return true;
}

function subPaths(data: ArrayLike<number>): Array<Array<[number, number]>> {
  const out: Array<Array<[number, number]>> = [];
  let current: Array<[number, number]> = [];
  for (let i = 0; i < data.length;) {
    const code = data[i++]!;
    if (code === 0) {
      if (current.length) out.push(current);
      current = [[data[i]!, data[i + 1]!]];
      i += 2;
    } else if (code === 1) {
      current.push([data[i]!, data[i + 1]!]);
      i += 2;
    } else if (code === 2) {
      current.push([data[i + 4]!, data[i + 5]!]);
      i += 6;
    } else if (code === 3) {
      current.push([data[i + 2]!, data[i + 3]!]);
      i += 4;
    } else if (code === 4) {
      if (current[0]) current.push(current[0]);
    } else {
      throw new Error(`Neznámý kód cesty ${code}.`);
    }
  }
  if (current.length) out.push(current);
  return out;
}

/** Barva z pdf.js (`#rrggbb`); ostatní prostory se převedou nebo označí `?`. */
function grayHex(g: number): string {
  const v = Math.round(g * 255)
    .toString(16)
    .padStart(2, '0');
  return `#${v}${v}${v}`;
}

function extractGraphics(ops: {
  fnArray: number[];
  argsArray: unknown[];
}): Pick<LayoutPage, 'fills' | 'strokes' | 'images'> {
  const fills: FilledShape[] = [];
  const strokes: StrokedSegment[] = [];
  const images: Box[] = [];
  let ctm: Matrix = IDENTITY;
  const stack: Array<{ ctm: Matrix; fill: string; width: number; dashed: boolean }> = [];
  let fill = '#000000';
  let width = 1;
  let dashed = false;

  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i]!;
    // Argumenty operátorů pdf.js mají podle operátoru různý tvar; tady se čtou jen známé.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const args = ops.argsArray[i] as any;
    if (fn === OPS.save) stack.push({ ctm, fill, width, dashed });
    else if (fn === OPS.restore) {
      const s = stack.pop();
      if (s) ({ ctm, fill, width, dashed } = s);
    } else if (fn === OPS.transform) ctm = multiply(args as Matrix, ctm);
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push({ ctm, fill, width, dashed });
      if (args?.[0]) ctm = multiply(args[0] as Matrix, ctm);
    } else if (fn === OPS.paintFormXObjectEnd) {
      const s = stack.pop();
      if (s) ({ ctm, fill, width, dashed } = s);
    } else if (fn === OPS.setFillRGBColor) fill = String(args[0]);
    else if (fn === OPS.setFillGray) fill = grayHex(Number(args[0]));
    else if (fn === OPS.setFillColorN || fn === OPS.setFillColor || fn === OPS.setFillCMYKColor)
      fill = '?';
    else if (fn === OPS.setLineWidth) width = Number(args[0]);
    else if (fn === OPS.setDash) dashed = Array.isArray(args[0]) && args[0].length > 0;
    else if (fn === OPS.constructPath) {
      const paintOp = args[0] as number;
      const data = args[1]?.[0] ?? args[1];
      if (!data) continue;
      const paths = subPaths(data).map((p) => p.map(([x, y]) => apply(ctm, x, y)));
      if (FILL_OPS.has(paintOp)) {
        for (const p of paths) {
          if (p.length < 3) continue;
          fills.push({ box: boxOf(p), color: fill, rect: isAxisAlignedRect(p) });
        }
      }
      if (STROKE_OPS.has(paintOp)) {
        const scale = Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2]));
        for (const p of paths) {
          for (let k = 0; k + 1 < p.length; k++) {
            strokes.push({
              x0: round(p[k]![0]),
              y0: round(p[k]![1]),
              x1: round(p[k + 1]![0]),
              y1: round(p[k + 1]![1]),
              width: round(width * scale),
              dashed,
            });
          }
        }
      }
    } else if (
      fn === OPS.paintImageXObject ||
      fn === OPS.paintInlineImageXObject ||
      fn === OPS.paintImageMaskXObject ||
      fn === OPS.paintImageXObjectRepeat
    ) {
      images.push(boxOf([apply(ctm, 0, 0), apply(ctm, 1, 0), apply(ctm, 0, 1), apply(ctm, 1, 1)]));
    }
  }
  return { fills, strokes, images };
}

/** Znaky z operátorů vykreslení textu v pořadí obsahu: mezera = `' '`, neznámý znak = `'\0'`. */
function glyphStream(ops: { fnArray: number[]; argsArray: unknown[] }): string[] {
  const stream: string[] = [];
  ops.fnArray.forEach((fn, i) => {
    if (fn !== OPS.showText) return;
    for (const g of (ops.argsArray[i] as [unknown[]])[0]) {
      if (typeof g === 'number' || !g) continue; // posun mezi znaky
      const unicode = (g as { unicode?: string }).unicode ?? '';
      if (unicode === '') stream.push('\0');
      for (const ch of unicode.normalize('NFKC')) stream.push(/\s/.test(ch) ? ' ' : ch);
    }
  });
  return stream;
}

/**
 * Určí položky textu, které jsou jen mezerou vloženou pdf.js (v obsahu PDF žádný znak mezery
 * není, pdf.js ji doplnil podle odstupu). Položky textu se přiřadí znak po znaku k znakům
 * v operátorech vykreslení. Při nesouladu vrací `null` (nic se neodebírá).
 */
export function fakeSpaceItems(texts: string[], ops: { fnArray: number[]; argsArray: unknown[] }) {
  const stream = glyphStream(ops);
  let at = 0;
  const fake = new Set<number>();
  for (let index = 0; index < texts.length; index++) {
    const chars = [...texts[index]!.normalize('NFKC')];
    let fakeChars = 0;
    for (const ch of chars) {
      if (/\s/.test(ch)) {
        if (stream[at] === ' ') at++;
        else fakeChars++;
      } else {
        while (stream[at] === ' ') at++;
        if (stream[at] !== ch && stream[at] !== '\0') return null;
        at++;
      }
    }
    if (chars.length > 0 && fakeChars === chars.length) fake.add(index);
  }
  return fake;
}

const stripSubset = (name: string) => name.replace(/^[A-Z]{6}\+/, '');

/** Načte PDF do `LayoutDocument`. Je deterministické a nic nevynechává. */
export async function extractLayout(data: Uint8Array, fileName: string): Promise<LayoutDocument> {
  const sha256 = createHash('sha256').update(data).digest('hex');
  const task = pdfjs.getDocument({
    data: new Uint8Array(data),
    useSystemFonts: false,
    fontExtraProperties: true,
    standardFontDataUrl: STANDARD_FONTS,
  });
  const doc = await task.promise;
  const meta = (await doc.getMetadata()).info as Record<string, unknown>;
  const pages: LayoutPage[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const view = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const ops = await page.getOperatorList();
    const runs: TextRun[] = [];
    const spaceBreaks: SpaceBreak[] = [];
    const rawItems = content.items.filter((item) => 'str' in item && item.str !== '') as Array<
      Extract<(typeof content.items)[number], { str: string }>
    >;
    const fake = fakeSpaceItems(
      rawItems.map((item) => item.str),
      ops as unknown as { fnArray: number[]; argsArray: unknown[] },
    );
    for (const [index, raw] of rawItems.entries()) {
      if (fake?.has(index)) {
        const near = (k: number) => {
          const other = rawItems[k];
          return other && !fake.has(k) && Math.abs(other.transform[5] - raw.transform[5]) <= 1
            ? other
            : undefined;
        };
        const before = near(index - 1);
        const after = near(index + 1);
        if (before && after) {
          const size = Math.max(
            Math.hypot(before.transform[0], before.transform[1]),
            Math.hypot(after.transform[0], after.transform[1]),
          );
          spaceBreaks.push({
            before: before.str.slice(-12),
            after: after.str.slice(0, 12),
            gapEm: round((after.transform[4] - (before.transform[4] + before.width)) / size),
            x: round(raw.transform[4]),
            y: round(raw.transform[5]),
            size: round(size),
          });
        }
        continue;
      }
      const font = page.commonObjs.has(raw.fontName)
        ? (page.commonObjs.get(raw.fontName) as { name?: string; bold?: boolean; italic?: boolean })
        : null;
      const name = stripSubset(font?.name ?? raw.fontName);
      runs.push({
        str: fromSymbolPrivateUse(raw.str),
        x: round(raw.transform[4]),
        y: round(raw.transform[5]),
        w: round(raw.width),
        size: round(Math.hypot(raw.transform[0], raw.transform[1])),
        font: name,
        bold: /(bold|black|heavy|semibold|demibold)/i.test(name) || font?.bold === true,
        italic: /(italic|oblique)/i.test(name) || font?.italic === true,
        symbol: /symbol/i.test(name),
      });
    }
    pages.push({
      page: n,
      width: round(view.width),
      height: round(view.height),
      runs,
      spaceBreaks,
      spaceAlignment: fake ? 'ok' : 'failed',
      ...extractGraphics(ops as unknown as { fnArray: number[]; argsArray: unknown[] }),
    });
  }
  await task.destroy();
  const str = (v: unknown) => (typeof v === 'string' ? v : null);
  return {
    source: { fileName, sha256, pages: pages.length },
    info: {
      title: str(meta.Title),
      producer: str(meta.Producer),
      creator: str(meta.Creator),
      created: str(meta.CreationDate),
    },
    pages,
  };
}
