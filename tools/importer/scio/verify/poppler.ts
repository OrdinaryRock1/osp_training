import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/**
 * Nezávislé čtení zdrojového PDF nástroji Poppler (pdftotext, pdftohtml, pdftoppm). Kontrola
 * nepoužívá pdf.js ani žádný kód parseru; zdrojem textu, poloh, písem a vykreslení je výhradně
 * Poppler. Xpdf (který má také `pdftotext`, ale bez `-bbox-layout`) se odmítá.
 */
export class ToolMissingError extends Error {}

export interface PopplerTools {
  dir: string;
  version: string;
  exe(name: 'pdftotext' | 'pdftohtml' | 'pdftoppm' | 'pdfinfo'): string;
}

const EXE = process.platform === 'win32' ? '.exe' : '';

async function versionOf(exe: string): Promise<string | null> {
  try {
    const { stdout, stderr } = await run(exe, ['-v']);
    return `${stdout}${stderr}`;
  } catch (error) {
    // `-v` vypíše verzi do stderr a některé sestavení skončí nenulovým kódem.
    const e = error as { stdout?: string; stderr?: string };
    const out = `${e.stdout ?? ''}${e.stderr ?? ''}`;
    return out.trim() === '' ? null : out;
  }
}

const isPoppler = (banner: string) => /poppler/i.test(banner);
const versionNumber = (banner: string) => /version\s+([\d.]+)/i.exec(banner)?.[1] ?? '0';
const cmpVersion = (a: string, b: string) => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
};

function candidateDirs(): string[] {
  const dirs: string[] = [];
  if (process.env.POPPLER_BIN) dirs.push(process.env.POPPLER_BIN);
  const local = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local');
  const pkgs = join(local, 'Microsoft', 'WinGet', 'Packages');
  if (existsSync(pkgs))
    for (const p of readdirSync(pkgs).filter((n) => /poppler/i.test(n)))
      for (const sub of readdirSync(join(pkgs, p)).filter((n) => /^poppler/i.test(n)))
        dirs.push(join(pkgs, p, sub, 'Library', 'bin'));
  for (const root of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) {
    if (!root || !existsSync(join(root, 'poppler'))) continue;
    for (const rel of readdirSync(join(root, 'poppler'))) {
      const sub = join(root, 'poppler', rel);
      for (const inner of existsSync(sub) ? readdirSync(sub) : [])
        dirs.push(join(sub, inner, 'Library', 'bin'));
    }
  }
  for (const d of (process.env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':'))
    if (d) dirs.push(d);
  return dirs;
}

/**
 * Najde Poppler: proměnná `POPPLER_BIN` (adresář s nástroji), pak běžná místa instalace a PATH.
 * Vybere nejnovější verzi; binárku, jejíž `-v` neobsahuje „Poppler“ (např. Xpdf), odmítne.
 */
export async function resolvePoppler(): Promise<PopplerTools> {
  const found: Array<{ dir: string; version: string }> = [];
  const rejected: string[] = [];
  for (const dir of [...new Set(candidateDirs())]) {
    const exe = join(dir, `pdftotext${EXE}`);
    if (!existsSync(exe)) continue;
    const banner = await versionOf(exe);
    if (!banner) continue;
    if (!isPoppler(banner)) {
      rejected.push(`${exe}: ${banner.split('\n')[0]!.trim()} (není Poppler)`);
      continue;
    }
    const complete = (['pdftohtml', 'pdftoppm', 'pdfinfo'] as const).every((n) =>
      existsSync(join(dir, `${n}${EXE}`)),
    );
    if (complete) found.push({ dir, version: versionNumber(banner) });
  }
  found.sort((a, b) => cmpVersion(b.version, a.version));
  const best = found[0];
  if (!best)
    throw new ToolMissingError(
      `Nenalezen Poppler (pdftotext, pdftohtml, pdftoppm, pdfinfo).${rejected.length ? ` Odmítnuto: ${rejected.join('; ')}.` : ''} Nastavte POPPLER_BIN na adresář s nástroji.`,
    );
  return {
    dir: best.dir,
    version: best.version,
    exe: (name) => join(best.dir, `${name}${EXE}`),
  };
}

// ---------- model ----------

/** Složené slovo rozdělené ve spojovníku („kulturně-“ / „-sociálním“) má ve větě jen jeden. */
export const joinSplitCompounds = (raw: string): string =>
  raw.replace(/(\p{L})-[^\S\n]*\n-(?=\p{L})/gu, '$1-');

/** Slovo s polohou; souřadnice v bodech, počátek vlevo NAHOŘE (jako v Poppleru). */
export interface PWord {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Úsek textu s písmem (z `pdftohtml -xml`), souřadnice v celých bodech, počátek vlevo nahoře. */
export interface PSegment {
  text: string;
  bold: boolean;
  italic: boolean;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  family: string;
}

export interface Gray {
  width: number;
  height: number;
  /** Pixelů na bod. */
  scale: number;
  data: Uint8Array;
}

export interface PPage {
  page: number;
  width: number;
  height: number;
  /** Text v pořadí obsahu (`pdftotext -raw`). */
  raw: string;
  words: PWord[];
  segments: PSegment[];
}

export interface PopplerDoc {
  tool: string;
  pages: PPage[];
  /** Vykreslení strany (`pdftoppm`, 216 dpi, odstíny šedi); načte se při prvním dotazu. */
  raster(page: number): Promise<Gray>;
  close(): Promise<void>;
}

export const RASTER_DPI = 216;

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#')
      return String.fromCodePoint(
        e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)),
      );
    return entities[e.toLowerCase()] ?? m;
  });

function parseBboxLayout(html: string): Array<{ width: number; height: number; words: PWord[] }> {
  const pages: Array<{ width: number; height: number; words: PWord[] }> = [];
  for (const m of html.matchAll(/<page width="([\d.]+)" height="([\d.]+)">([\s\S]*?)<\/page>/g)) {
    const words: PWord[] = [];
    for (const w of m[3]!.matchAll(
      /<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">([\s\S]*?)<\/word>/g,
    ))
      words.push({
        x0: Number(w[1]),
        y0: Number(w[2]),
        x1: Number(w[3]),
        y1: Number(w[4]),
        text: decode(w[5]!).normalize('NFC'),
      });
    pages.push({ width: Number(m[1]), height: Number(m[2]), words });
  }
  return pages;
}

function parseXml(xml: string): PSegment[][] {
  const pages: PSegment[][] = [];
  for (const pm of xml.matchAll(/<page number="(\d+)"[^>]*>([\s\S]*?)<\/page>/g)) {
    const fonts = new Map<string, string>();
    for (const f of pm[2]!.matchAll(/<fontspec id="(\d+)"[^>]*family="([^"]*)"/g))
      fonts.set(f[1]!, decode(f[2]!));
    const segs: PSegment[] = [];
    for (const t of pm[2]!.matchAll(
      /<text top="(-?\d+)" left="(-?\d+)" width="(\d+)" height="(\d+)" font="(\d+)">([\s\S]*?)<\/text>/g,
    )) {
      const family = fonts.get(t[5]!) ?? '';
      const inner = t[6]!;
      const bold = /<b>/.test(inner) || /bold|black|heavy/i.test(family);
      const italic = /<i>/.test(inner) || /italic|oblique/i.test(family);
      const text = decode(inner.replace(/<[^>]+>/g, '')).normalize('NFC');
      const left = Number(t[2]);
      const top = Number(t[1]);
      segs.push({
        text,
        bold,
        italic,
        x0: left,
        y0: top,
        x1: left + Number(t[3]),
        y1: top + Number(t[4]),
        family,
      });
    }
    pages.push(segs);
  }
  return pages;
}

function parsePgm(buf: Buffer, scale: number): Gray {
  // P5 <šířka> <výška> 255 \n <data>
  let pos = 0;
  const token = (): string => {
    while (/\s/.test(String.fromCharCode(buf[pos]!))) pos++;
    let s = '';
    while (!/\s/.test(String.fromCharCode(buf[pos]!))) s += String.fromCharCode(buf[pos++]!);
    return s;
  };
  if (token() !== 'P5') throw new Error('Neočekávaný formát obrázku z pdftoppm.');
  const width = Number(token());
  const height = Number(token());
  token();
  pos++;
  return { width, height, scale, data: new Uint8Array(buf.subarray(pos, pos + width * height)) };
}

export async function readPopplerDoc(pdfPath: string, tools: PopplerTools): Promise<PopplerDoc> {
  const dir = await mkdtemp(join(tmpdir(), 'scio-verify-'));
  const opts = { maxBuffer: 1 << 28 };
  const bboxFile = join(dir, 'bbox.html');
  const rawFile = join(dir, 'raw.txt');
  await run(tools.exe('pdftotext'), ['-enc', 'UTF-8', '-bbox-layout', pdfPath, bboxFile], opts);
  await run(tools.exe('pdftotext'), ['-enc', 'UTF-8', '-raw', pdfPath, rawFile], opts);
  const { stdout: xml } = await run(
    tools.exe('pdftohtml'),
    ['-xml', '-zoom', '1', '-i', '-q', '-fontfullname', '-stdout', pdfPath],
    { ...opts, encoding: 'utf8' },
  );
  const bbox = parseBboxLayout(await readFile(bboxFile, 'utf8'));
  const rawPages = (await readFile(rawFile, 'utf8')).split('\f');
  if (rawPages.at(-1)?.trim() === '') rawPages.pop();
  const segments = parseXml(xml);
  if (bbox.length !== rawPages.length || bbox.length !== segments.length)
    throw new Error(
      `Poppler vrátil různý počet stran (bbox ${bbox.length}, text ${rawPages.length}, xml ${segments.length}).`,
    );
  const cache = new Map<number, Gray>();
  return {
    tool: `Poppler ${tools.version}`,
    pages: bbox.map((b, i) => ({
      page: i + 1,
      width: b.width,
      height: b.height,
      raw: joinSplitCompounds(rawPages[i]!.normalize('NFC')),
      words: b.words,
      segments: segments[i]!,
    })),
    async raster(page: number): Promise<Gray> {
      const hit = cache.get(page);
      if (hit) return hit;
      const prefix = join(dir, `p${page}`);
      await run(
        tools.exe('pdftoppm'),
        [
          '-r',
          String(RASTER_DPI),
          '-gray',
          '-f',
          String(page),
          '-l',
          String(page),
          pdfPath,
          prefix,
        ],
        opts,
      );
      const file = readdirSync(dir).find((f) => f.startsWith(`p${page}-`) && f.endsWith('.pgm'));
      if (!file) throw new Error(`pdftoppm nevytvořil obrázek strany ${page}.`);
      const gray = parsePgm(await readFile(join(dir, file)), RASTER_DPI / 72);
      cache.set(page, gray);
      return gray;
    },
    async close() {
      await rm(dir, { recursive: true, force: true });
    },
  };
}
