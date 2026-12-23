import { stripWs } from './source';
import type { RenderedQuestion, RenderedText } from './dom';

/**
 * Čisté kontroly (bez vstupu/výstupu), aby šly testovat záměrně podstrčenými chybami.
 * Pravda o textu pochází z `pdftotext`; vykreslený obsah z DOM prohlížeče.
 */
export type Level = 'FAIL' | 'REVIEW';
export interface Finding {
  check: string;
  level: Level;
  message: string;
}

// ---------- pomocné funkce ----------

export function countChars(text: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const ch of [...text]) m.set(ch, (m.get(ch) ?? 0) + 1);
  return m;
}

/** Rozdíl multimnožin znaků; prázdný řetězec = shoda. */
export function bagDiff(expected: string, found: string): string {
  const a = countChars(expected);
  const b = countChars(found);
  const missing: string[] = [];
  const extra: string[] = [];
  for (const [ch, n] of a) if ((b.get(ch) ?? 0) < n) missing.push(`${ch}×${n - (b.get(ch) ?? 0)}`);
  for (const [ch, n] of b) if ((a.get(ch) ?? 0) < n) extra.push(`${ch}×${n - (a.get(ch) ?? 0)}`);
  const parts: string[] = [];
  if (missing.length) parts.push(`v obrázku chybí znaky: ${missing.join(' ')}`);
  if (extra.length) parts.push(`v obrázku jsou navíc znaky: ${extra.join(' ')}`);
  return parts.join('; ');
}

/** První místo, kde se dva texty liší, s kontextem. */
export function describeDiff(expected: string, found: string): string {
  let i = 0;
  while (i < expected.length && i < found.length && expected[i] === found[i]) i++;
  const snip = (s: string) =>
    `${i > 12 ? '…' : ''}${s.slice(Math.max(0, i - 12), i + 28)}${s.length > i + 28 ? '…' : ''}`;
  return `na znaku ${i}: zdroj „${snip(found)}“, obrázek „${snip(expected)}“`;
}

// ---------- rozdělení textu zdroje podle čísel otázek ----------

/** Úseky textu strany: před první otázkou a od záhlaví každé otázky po další. Bez mezer. */
export function splitChunks(
  raw: string,
  known: number[],
): { start: string; chunks: Map<number, string>; order: number[] } {
  const wanted = new Set(known);
  const seen = new Set<number>();
  const chunks = new Map<number, string>();
  const order: number[] = [];
  let current: number | null = null;
  let start = '';
  const bucket: string[] = [];
  const flush = () => {
    const text = stripWs(bucket.join('\n'));
    if (current === null) start = text;
    else chunks.set(current, text);
    bucket.length = 0;
  };
  for (const line of raw.split('\n')) {
    const m = /^\s*(\d{1,3})\.\s*$/.exec(line);
    if (m && wanted.has(Number(m[1])) && !seen.has(Number(m[1]))) {
      flush();
      current = Number(m[1]);
      seen.add(current);
      order.push(current);
    } else bucket.push(line);
  }
  flush();
  return { start, chunks, order };
}

// ---------- průchod textem úseku ----------

export type Item =
  | { kind: 'text'; text: string; label: string; loose?: boolean }
  | { kind: 'bag'; chars: string; label: string; weak?: boolean };

const FORMULA_CHARS = /[\d=+\-−–×÷·/^#<>≤≥%√]/u;

export interface Consumed {
  rest: string;
  findings: Finding[];
}

/** Spotřebuje položky z počátku úseku v pořadí. Texty přesně, „bag“ jen jako multimnožinu znaků. */
export function consume(rest: string, items: Item[], check: string): Consumed {
  const findings: Finding[] = [];
  let text = rest;
  for (const item of items) {
    if (item.kind === 'text') {
      if (item.text === '') continue;
      if (text.startsWith(item.text)) {
        text = text.slice(item.text.length);
        continue;
      }
      // Vzorce čte pdftotext v jiném pořadí než je zapsané (čitatel, jmenovatel, index); stejné
      // znaky v jiném pořadí proto nejsou důkaz chyby, ale ani shoda: REVIEW.
      const n = [...item.text].length;
      const head = [...text].slice(0, n).join('');
      if (item.loose && !bagDiff(item.text, head) && FORMULA_CHARS.test(item.text)) {
        findings.push({
          check: 'formula-order',
          level: 'REVIEW',
          message: `${item.label}: stejné znaky, ale v jiném pořadí než ve zdroji (u vzorců čte pdftotext čitatele, jmenovatele a indexy v jiném pořadí); pořadí je třeba zkontrolovat ručně.`,
        });
        text = [...text].slice(n).join('');
        continue;
      }
      findings.push({
        check,
        level: 'FAIL',
        message: `${item.label}: text se liší od zdroje ${describeDiff(item.text, text.slice(0, item.text.length + 12))}.`,
      });
      return { rest: text, findings };
    }
    const n = [...item.chars].length;
    const head = [...text].slice(0, n).join('');
    const diff = bagDiff(item.chars, head);
    if (diff) {
      findings.push({
        check,
        level: 'FAIL',
        message: `${item.label}: znaky se neshodují se zdrojem (${diff}).`,
      });
      return { rest: text, findings };
    }
    text = [...text].slice(n).join('');
  }
  return { rest: text, findings };
}

// ---------- model kontextu a otázky pro kontrolu textu ----------

export interface ContextExpect {
  id: string;
  /** Očekávaný text (bez mezer) a zda jej lze ověřit pořadím; `bag` = jen multimnožina znaků. */
  text: string;
  mode: 'ordered' | 'bag';
}

/** Co musí být na začátku prvého úseku strany: hlavička oddílu a patička. */
const FURNITURE = [/^\d{1,4}[^\d]{0,40}oddíl\d{1,4}/u, /^©Scio\d{4}\d{1,3}/u];

export function consumeFurniture(start: string): { rest: string; found: number } {
  let rest = start;
  let found = 0;
  for (let guard = 0; guard < 3; guard++) {
    const hit = FURNITURE.map((re) => re.exec(rest)).find(Boolean);
    if (!hit) break;
    rest = rest.slice(hit[0].length);
    found++;
  }
  return { rest, found };
}

const TAIL_FURNITURE = ['Nenídovolenozabývatsepředchozímoddílem!'];

/** Postupně odebírá z úseku kontexty, jejichž text na něj navazuje; vrací zbytek a použité id. */
export function drainContexts(
  rest: string,
  pool: ContextExpect[],
  used: Set<string>,
): { rest: string; taken: string[] } {
  const taken: string[] = [];
  let text = rest;
  for (let guard = 0; guard < 50 && text.length > 0; guard++) {
    let hit: ContextExpect | undefined;
    for (const c of pool) {
      if (used.has(c.id) || c.text === '') continue;
      if (
        c.mode === 'ordered'
          ? text.startsWith(c.text)
          : !bagDiff(c.text, [...text].slice(0, [...c.text].length).join(''))
      ) {
        hit = c;
        break;
      }
    }
    if (!hit) {
      // Opakující se věta na konci oddílu (není součástí žádné otázky ani kontextu).
      const tail = TAIL_FURNITURE.find((t) => text.startsWith(t));
      if (!tail) break;
      text = text.slice(tail.length);
      continue;
    }
    used.add(hit.id);
    taken.push(hit.id);
    text = c2rest(text, hit);
  }
  return { rest: text, taken };
}
const c2rest = (text: string, c: ContextExpect) => [...text].slice([...c.text].length).join('');

// ---------- kontrola jedné otázky proti DOM ----------

/** Položky otázky (zadání, nadpisy skupin, možnosti) v pořadí, v jakém je napsal Word. */
export function questionItems(
  r: RenderedQuestion,
  cropChars: (id: string) => string | null,
  label: (s: string) => string = (s) => s,
  loose = false,
): { items: Item[]; figures: number; headings: string[]; unknownCrops: string[] } {
  const items: Item[] = [];
  let figures = 0;
  const unknownCrops: string[] = [];
  const headings: string[] = [];
  const textItem = (t: RenderedText, what: string) => {
    if (t.columns !== null && t.text === '' && t.images === 0) {
      headings.push(t.columns);
      return;
    }
    if (t.images > 0) {
      figures += t.images;
      let chars = '';
      for (const id of t.cropIds) {
        const c = cropChars(id);
        if (c === null) unknownCrops.push(id);
        else chars += c;
      }
      if (t.cropIds.length < t.images) unknownCrops.push('(obrázek bez identifikátoru výřezu)');
      items.push({ kind: 'bag', chars: stripWs(chars + t.text), label: label(what) });
      return;
    }
    items.push({ kind: 'text', text: stripWs(t.text), label: label(what), loose });
  };
  r.stem.forEach((s, i) => textItem(s, `zadání (část ${i + 1})`));
  const groups = [...new Set(r.options.map((o) => o.group))];
  for (const g of groups) {
    const h = r.headings.find((x) => x.group === g);
    if (h) textItem(h, `nadpis skupiny ${g}`);
    for (const o of r.options.filter((x) => x.group === g)) {
      items.push({ kind: 'text', text: `(${o.label})`, label: label(`návěští ${o.label}`) });
      textItem(o, `možnost ${o.label}`);
    }
  }
  return { items, figures, headings, unknownCrops };
}

/** V možnostech nesmí zůstat značka tučného písma, rámečku ani zvýraznění (označení odpovědi). */
export function checkOptionMarks(r: RenderedQuestion): Finding[] {
  return r.options
    .filter((o) => o.marks.length > 0)
    .map((o) => ({
      check: 'leak-markup',
      level: 'FAIL' as const,
      message: `Možnost ${o.label} obsahuje značku vyznačení (${[...new Set(o.marks)].join(', ')}), kterou smí mít jen označená správná odpověď.`,
    }));
}

/** Možnosti se nesmí vzhledem lišit (jinak by obrázek prozrazoval klíč). */
export function checkOptionStyles(r: RenderedQuestion): Finding[] {
  const styles = new Set(r.options.map((o) => o.style));
  if (styles.size <= 1) return [];
  return [
    {
      check: 'leak-style',
      level: 'FAIL',
      message: `Možnosti se v obrázku liší vzhledem (tučnost, rámeček, barva nebo velikost): ${styles.size} různých stylů.`,
    },
  ];
}

export function checkLayout(r: RenderedQuestion): Finding[] {
  const out: Finding[] = [];
  const l = r.layout;
  if (l.overflowX)
    out.push({ check: 'overflow', level: 'FAIL', message: 'Obsah přetéká přes šířku obrázku.' });
  if (l.outsideOptions > 0)
    out.push({
      check: 'overflow',
      level: 'FAIL',
      message: `${l.outsideOptions} možností leží mimo obrázek.`,
    });
  if (l.overlaps > 0)
    out.push({
      check: 'overlap',
      level: 'FAIL',
      message: `Bloky obrázku se překrývají (${l.overlaps}).`,
    });
  if (l.brokenImages > 0)
    out.push({
      check: 'figure',
      level: 'FAIL',
      message: `Nenačetl se ${l.brokenImages} vložený výřez.`,
    });
  return out;
}

/** Formátování: multimnožiny kurzívy, tučného písma a podtržení musí být stejné jako ve zdroji. */
export function checkFormatting(
  what: string,
  source: { italic: string; bold: string; underline: string },
  rendered: { italic: string; bold: string; underline: string },
): Finding[] {
  const out: Finding[] = [];
  for (const [key, name] of [
    ['italic', 'kurzíva'],
    ['bold', 'významové tučné písmo'],
    ['underline', 'podtržení'],
  ] as const) {
    const diff = bagDiff(source[key], rendered[key]);
    if (diff) {
      out.push({
        check: `format-${key}`,
        level: 'FAIL',
        message: `${what}: ${name} se neshoduje se zdrojem (${diff.replace('v obrázku chybí', 'chybí označení u').replace('v obrázku jsou navíc', 'navíc označeno')}).`,
      });
    }
  }
  return out;
}

export function sumStatus(findings: Finding[]): 'PASS' | 'FAIL' | 'REVIEW' {
  if (findings.some((f) => f.level === 'FAIL')) return 'FAIL';
  if (findings.length > 0) return 'REVIEW';
  return 'PASS';
}

/** Počet vynechaných míst (řady podtržítek) ve zdroji a v obrázku musí být stejný. */
export function checkBlanks(sourceChunk: string, items: Item[]): Finding[] {
  const count = (t: string) => (t.match(/_{2,}/g) ?? []).length;
  const src = count(sourceChunk);
  const out = count(items.map((i) => (i.kind === 'text' ? i.text : i.chars)).join(''));
  return src === out
    ? []
    : [
        {
          check: 'blanks',
          level: 'FAIL',
          message: `Počet vynechaných míst se liší: zdroj ${src}, obrázek ${out}.`,
        },
      ];
}

/** Znak, pro který písmo nemá glyf, se v obrázku zobrazí jako prázdný čtvereček. */
export function checkGlyphs(r: RenderedQuestion): Finding[] {
  return r.missingGlyphs.length === 0
    ? []
    : [
        {
          check: 'glyphs',
          level: 'FAIL',
          message: `V obrázku chybí glyfy (zobrazí se jako čtvereček) pro znaky: ${r.missingGlyphs
            .map((c) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`)
            .join(' ')}.`,
        },
      ];
}
