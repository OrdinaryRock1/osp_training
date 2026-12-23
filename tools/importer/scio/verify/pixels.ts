import { deflateSync, inflateSync } from 'node:zlib';
import type { Gray } from './poppler';

/**
 * Pixelové porovnání výřezu s vykreslením stránky nástrojem Poppler. Žádné závislosti na
 * parseru ani na pdf.js: PNG výřezu se dekóduje zde, vykreslení stránky přichází z `pdftoppm`.
 */
export interface Img {
  width: number;
  height: number;
  /** Odstíny šedi 0–255, bílá = 255. */
  data: Uint8Array;
}

/** Pixel je inkoust, je-li tmavší než tato hodnota. */
export const INK = 200;

/** Dekóduje PNG (8 bit, RGB/RGBA/šedá, bez prokládání) na odstíny šedi; průhlednost = bílá. */
export function decodePng(png: Buffer): Img {
  if (png.readUInt32BE(0) !== 0x89504e47) throw new Error('Není PNG.');
  let pos = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let colorType = 0;
  const idat: Buffer[] = [];
  while (pos < png.length) {
    const len = png.readUInt32BE(pos);
    const type = png.toString('ascii', pos + 4, pos + 8);
    const body = png.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      depth = body[8]!;
      colorType = body[9]!;
      if (body[12] !== 0) throw new Error('Prokládané PNG se nepodporuje.');
    } else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (depth !== 8) throw new Error('Podporováno je jen 8bitové PNG.');
  const channels =
    colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 6 ? 4 : colorType === 4 ? 2 : 0;
  if (!channels) throw new Error('Nepodporovaný typ PNG.');
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[y * stride + x - channels]! : 0;
      const b = y > 0 ? out[(y - 1) * stride + x]! : 0;
      const c = x >= channels && y > 0 ? out[(y - 1) * stride + x - channels]! : 0;
      let v = row[x]!;
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * stride + x] = v & 255;
    }
  }
  const data = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const o = i * channels;
    const alpha = channels === 4 ? out[o + 3]! : channels === 2 ? out[o + 1]! : 255;
    const g = channels >= 3 ? 0.299 * out[o]! + 0.587 * out[o + 1]! + 0.114 * out[o + 2]! : out[o]!;
    data[i] = Math.round(255 - ((255 - g) * alpha) / 255);
  }
  return { width, height, data };
}

/** Obdélník v pixelech [x0,x1) × [y0,y1). */
export interface PxRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Oblast z bodů PDF (počátek vlevo dole) na pixely obrázku Poppleru (počátek vlevo nahoře). */
export function regionPx(
  page: { height: number },
  scale: number,
  r: { x0: number; y0: number; x1: number; y1: number },
  round: (v: number) => number = Math.round,
): PxRect {
  return {
    x0: round(r.x0 * scale),
    x1: round(r.x1 * scale),
    y0: round((page.height - r.y1) * scale),
    y1: round((page.height - r.y0) * scale),
  };
}

/** Vyřízne oblast z vykreslení stránky; maska (obdélníky v bodech PDF) zabílí čáry rámečku. */
export function cutRegion(
  page: Gray,
  pageHeightPt: number,
  region: { x0: number; y0: number; x1: number; y1: number },
  masks: Array<{ x0: number; y0: number; x1: number; y1: number }>,
): Img {
  const r = regionPx({ height: pageHeightPt }, page.scale, region);
  const w = r.x1 - r.x0;
  const h = r.y1 - r.y0;
  const data = new Uint8Array(w * h).fill(255);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const sx = r.x0 + x;
      const sy = r.y0 + y;
      if (sx >= 0 && sy >= 0 && sx < page.width && sy < page.height)
        data[y * w + x] = page.data[sy * page.width + sx]!;
    }
  for (const m of masks) {
    const p = regionPx({ height: pageHeightPt }, page.scale, m, (v) => v);
    const mx0 = Math.floor(p.x0) - r.x0;
    const mx1 = Math.ceil(p.x1) - r.x0;
    const my0 = Math.floor(p.y0) - r.y0;
    const my1 = Math.ceil(p.y1) - r.y0;
    for (let y = Math.max(0, my0); y < Math.min(h, my1); y++)
      for (let x = Math.max(0, mx0); x < Math.min(w, mx1); x++) data[y * w + x] = 255;
  }
  return { width: w, height: h, data };
}

const isInk = (img: Img, x: number, y: number) =>
  x >= 0 && y >= 0 && x < img.width && y < img.height && img.data[y * img.width + x]! < INK;

/** Dotýká se inkoust okraje obrázku (znak nebo čára pokračuje za okraj)? */
export function inkAtBorder(img: Img, margin = 0): string[] {
  const sides: string[] = [];
  const m = margin;
  for (let x = 0; x < img.width; x++) {
    if (isInk(img, x, m)) sides.push('nahoře');
    if (isInk(img, x, img.height - 1 - m)) sides.push('dole');
  }
  for (let y = 0; y < img.height; y++) {
    if (isInk(img, m, y)) sides.push('vlevo');
    if (isInk(img, img.width - 1 - m, y)) sides.push('vpravo');
  }
  return [...new Set(sides)];
}

/**
 * Inkoust na okraji celé stránky (mimo výřez) navazující na inkoust uvnitř: vyříznutá oblast
 * by útržek čáry nebo znaku. Kontroluje se na vykreslení stránky, ne na našem PNG.
 */
export function inkContinuesOutside(
  page: Gray,
  pageHeightPt: number,
  region: { x0: number; y0: number; x1: number; y1: number },
  masks: Array<{ x0: number; y0: number; x1: number; y1: number }>,
): string[] {
  const r = regionPx({ height: pageHeightPt }, page.scale, region);
  const pm = masks.map((m) => regionPx({ height: pageHeightPt }, page.scale, m, (v) => v));
  const masked = (x: number, y: number) =>
    pm.some(
      (p) =>
        x >= Math.floor(p.x0) &&
        x < Math.ceil(p.x1) &&
        y >= Math.floor(p.y0) &&
        y < Math.ceil(p.y1),
    );
  const ink = (x: number, y: number) =>
    x >= 0 &&
    y >= 0 &&
    x < page.width &&
    y < page.height &&
    page.data[y * page.width + x]! < INK &&
    !masked(x, y);
  const sides = new Set<string>();
  for (let x = r.x0; x < r.x1; x++) {
    if (ink(x, r.y0) && ink(x, r.y0 - 1)) sides.add('nahoře');
    if (ink(x, r.y1 - 1) && ink(x, r.y1)) sides.add('dole');
  }
  for (let y = r.y0; y < r.y1; y++) {
    if (ink(r.x0, y) && ink(r.x0 - 1, y)) sides.add('vlevo');
    if (ink(r.x1 - 1, y) && ink(r.x1, y)) sides.add('vpravo');
  }
  return [...sides];
}

interface Component {
  /** Indexy pixelů. */
  px: number[];
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function components(img: Img, minArea = 3): Component[] {
  const seen = new Uint8Array(img.width * img.height);
  const out: Component[] = [];
  for (let start = 0; start < img.data.length; start++) {
    if (seen[start] || img.data[start]! >= INK) continue;
    const stack = [start];
    seen[start] = 1;
    const px: number[] = [];
    let x0 = img.width;
    let y0 = img.height;
    let x1 = 0;
    let y1 = 0;
    while (stack.length) {
      const p = stack.pop()!;
      px.push(p);
      const x = p % img.width;
      const y = (p - x) / img.width;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= img.width || ny >= img.height) continue;
          const n = ny * img.width + nx;
          if (!seen[n] && img.data[n]! < INK) {
            seen[n] = 1;
            stack.push(n);
          }
        }
    }
    if (px.length >= minArea) out.push({ px, x0, y0, x1, y1 });
  }
  return out;
}

/** Binární maska inkoustu zvětšená o `r` pixelů (čtvercové okolí). */
function dilate(img: Img, r: number): Uint8Array {
  const w = img.width;
  const h = img.height;
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (img.data[y * w + x]! >= INK) continue;
      for (let dx = -r; dx <= r; dx++) if (x + dx >= 0 && x + dx < w) tmp[y * w + x + dx] = 1;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!tmp[y * w + x]) continue;
      for (let dy = -r; dy <= r; dy++) if (y + dy >= 0 && y + dy < h) out[(y + dy) * w + x] = 1;
    }
  return out;
}

export interface CompareResult {
  /** Součásti zdroje (Poppler), které v našem obrázku chybí. */
  missing: number;
  /** Součásti našeho obrázku, které ve zdroji nejsou. */
  extra: number;
  /** Příklad první chybějící součásti (pixely v obrázku zdroje). */
  where: string | null;
  dx: number;
  dy: number;
}

/**
 * Porovná náš výřez se stejnou oblastí vykreslenou Popplerem po souvislých součástech: každá
 * součást jedné strany musí být (po posunu o ≤ `shift` pixelů a s tolerancí `tol` pixelů, protože
 * vykreslovače se liší ve vyhlazení) z ≥ 85 % pokryta inkoustem druhé strany. Chybějící
 * exponent, řádek tabulky, znaménko nebo čára i cizí obsah tak vyjdou jako rozdíl.
 */
export function compareImages(ours: Img, theirs: Img, shift = 1, tol = 2): CompareResult {
  // Počáteční posun podle ohraničení obsahu (výřezy se liší o zaokrouhlení na pixely), pak ±shift.
  const mo = margins(ours);
  const mt = margins(theirs);
  const bases: Array<[number, number]> = [[0, 0]];
  if (mo && mt) bases.unshift([mt.left - mo.left, mt.top - mo.top]);
  let best: CompareResult | null = null;
  for (const [bx, by] of bases)
    for (let dy = -shift; dy <= shift; dy++)
      for (let dx = -shift; dx <= shift; dx++) {
        const r = scoreOffset(ours, theirs, bx + dx, by + dy, tol);
        if (!best || r.missing + r.extra < best.missing + best.extra) best = r;
        if (best.missing + best.extra === 0) return best;
      }
  return best!;
}

function shifted(img: Img, dx: number, dy: number, w: number, h: number): Img {
  const data = new Uint8Array(w * h).fill(255);
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < w && ny < h) data[ny * w + nx] = img.data[y * img.width + x]!;
    }
  return { width: w, height: h, data };
}

function scoreOffset(ours: Img, theirs: Img, dx: number, dy: number, tol: number): CompareResult {
  const w = Math.max(ours.width, theirs.width) + 8;
  const h = Math.max(ours.height, theirs.height) + 8;
  const a = shifted(ours, dx, dy, w, h);
  const b = shifted(theirs, 0, 0, w, h);
  const da = dilate(a, tol);
  const db = dilate(b, tol);
  let missing = 0;
  let extra = 0;
  let where: string | null = null;
  for (const c of components(b)) {
    let covered = 0;
    for (const p of c.px) if (da[p]) covered++;
    if (covered / c.px.length < 0.85) {
      missing++;
      where ??= `x ${c.x0}–${c.x1}, y ${c.y0}–${c.y1} px`;
    }
  }
  for (const c of components(a)) {
    let covered = 0;
    for (const p of c.px) if (db[p]) covered++;
    if (covered / c.px.length < 0.85) extra++;
  }
  return { missing, extra, where, dx, dy };
}

/** Souvislé tmavé úseky (vodorovné, nebo svislé) dané nejmenší délky v pixelech. */
export function lineRuns(
  img: Img,
  horizontal: boolean,
  minLen: number,
  maxThick: number,
  threshold = 140,
): Array<{ a0: number; a1: number; at: number }> {
  const dark = (x: number, y: number) => img.data[y * img.width + x]! < threshold;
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

/**
 * Rovné čáry zdroje (svislé i vodorovné, tenké a delší než ~5,5 b) musí být i v našem obrázku
 * (po posunu `dx`, `dy` z porovnání). Absolutní hodnota, zlomková čára, odmocnina nebo pruh nad
 * výrazem jsou kreslené čáry, které `pdftotext` nevidí; chybějící čára mění význam výrazu.
 * Vrací popisy chybějících čar (pixely zdroje).
 */
export function missingLines(
  ours: Img,
  theirs: Img,
  dx: number,
  dy: number,
  scale: number,
): string[] {
  const w = Math.max(ours.width, theirs.width) + 8;
  const h = Math.max(ours.height, theirs.height) + 8;
  const a = shifted(ours, dx, dy, w, h);
  const b = shifted(theirs, 0, 0, w, h);
  const minLen = Math.round(5.5 * scale);
  const out: string[] = [];
  // Čára zdroje musí mít v našem obrázku inkoust podél celé délky (±2 px napříč; jiný vykreslovač
  // jinak vyhlazuje a posouvá čáru o zlomek pixelu).
  const inkNear = (horizontal: boolean, at: number, v: number) => {
    for (let d = -2; d <= 2; d++) {
      const x = horizontal ? v : Math.round(at) + d;
      const y = horizontal ? Math.round(at) + d : v;
      if (x >= 0 && y >= 0 && x < w && y < h && a.data[y * w + x]! < 215) return true;
    }
    return false;
  };
  for (const horizontal of [false, true]) {
    for (const t of lineRuns(b, horizontal, minLen, 5)) {
      const len = t.a1 - t.a0 + 1;
      let covered = 0;
      for (let v = t.a0; v <= t.a1; v++) if (inkNear(horizontal, t.at, v)) covered++;
      if (covered < 0.85 * len)
        out.push(
          horizontal
            ? `vodorovná čára, x ${t.a0}–${t.a1}, y ${Math.round(t.at)} px`
            : `svislá čára, x ${Math.round(t.at)}, y ${t.a0}–${t.a1} px`,
        );
    }
  }
  return out;
}

/** Okraj bílého místa mezi obsahem a hranou obrázku (pixely) nahoře, dole, vlevo, vpravo. */
export function margins(
  img: Img,
): { top: number; bottom: number; left: number; right: number } | null {
  let x0 = img.width;
  let y0 = img.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++)
      if (img.data[y * img.width + x]! < INK) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return null;
  return { top: y0, bottom: img.height - 1 - y1, left: x0, right: img.width - 1 - x1 };
}

/**
 * Střední tloušťka tahů v pixelech: průměr délek běhů inkoustu kratších než 10 px (delší běhy
 * jsou podélné směry tahů, ne jejich tloušťka), ve vodorovném i svislém směru.
 */
export function strokeWidth(img: Img): number {
  return strokeStats(img).avg;
}

/** Průměr a dolní čtvrtina délek běhů (nejtenčí tahy; tučné písmo je posune o celý pixel výš). */
export function strokeStats(img: Img): { avg: number; p25: number } {
  const runs: number[] = [];
  const add = (len: number) => {
    if (len > 0 && len < 10) runs.push(len);
  };
  for (let y = 0; y < img.height; y++) {
    let len = 0;
    for (let x = 0; x <= img.width; x++) {
      if (x < img.width && isInk(img, x, y)) len++;
      else {
        add(len);
        len = 0;
      }
    }
  }
  for (let x = 0; x < img.width; x++) {
    let len = 0;
    for (let y = 0; y <= img.height; y++) {
      if (y < img.height && isInk(img, x, y)) len++;
      else {
        add(len);
        len = 0;
      }
    }
  }
  if (runs.length === 0) return { avg: 0, p25: 0 };
  runs.sort((x, y) => x - y);
  return {
    avg: runs.reduce((x, y) => x + y, 0) / runs.length,
    p25: runs[Math.floor(runs.length * 0.25)]!,
  };
}

// ---------- zápis PNG (pro testy se záměrnou chybou a pro sestavu) ----------

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (buf: Buffer) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** PNG v odstínech šedi (8 bit, bez prokládání). */
export function encodePng(img: Img): Buffer {
  const raw = Buffer.alloc(img.height * (img.width + 1));
  for (let y = 0; y < img.height; y++) {
    raw[y * (img.width + 1)] = 0;
    Buffer.from(img.data.buffer, img.data.byteOffset + y * img.width, img.width).copy(
      raw,
      y * (img.width + 1) + 1,
    );
  }
  const chunk = (type: string, body: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
    return Buffer.concat([head, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.width, 0);
  ihdr.writeUInt32BE(img.height, 4);
  ihdr[8] = 8;
  ihdr[9] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
