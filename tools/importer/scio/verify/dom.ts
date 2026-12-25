import { writeFile } from 'node:fs/promises';
import type { Page } from 'playwright-core';

/** tsx (esbuild) vkládá do funkcí pomocnou `__name`, kterou prohlížeč nezná. */
export async function defineNameHelper(page: Page): Promise<void> {
  await page.evaluate('window.__name = (f) => f');
}

/** Znaky se zvláštním formátováním, bez mezer, v pořadí výskytu. */
export interface FormatChars {
  italic: string;
  bold: string;
  underline: string;
}
export interface RenderedText extends FormatChars {
  /** Text bez mezer a zalomení (jen to se normalizuje). */
  text: string;
  mathy: boolean;
  images: number;
  /** Identifikátory výřezů (`data-crop`) v pořadí; obrázek bez identifikátoru je chyba. */
  cropIds: string[];
  /** Nadpisy sloupců „vlevo vpravo“ (bez mezer), jsou-li v bloku. */
  columns: string | null;
}
export interface RenderedOption extends RenderedText {
  label: string;
  group: string;
  /** Značky v možnosti, které označují vyznačení (tučné, rámeček, zvýraznění, vlastní styl). */
  marks: string[];
  /** Vzhled možnosti bez kurzívy (jednotný pro všechny možnosti, jinak by prozrazoval klíč). */
  style: string;
}
export interface RenderedQuestion {
  /** Znaky mimo ASCII, pro které prohlížeč nenašel glyf (zobrazily by se jako čtvereček). */
  missingGlyphs: string[];
  contexts: Array<RenderedText & { id: string }>;
  stem: RenderedText[];
  headings: Array<RenderedText & { group: string }>;
  options: RenderedOption[];
  /** Text (bez mezer) každého odstavce zadání a kontextů v pořadí; možnosti a tabulky mimo. */
  paragraphs: string[];
  /** Čísla s mezerou mezi tisíci, která jsou v obrázku rozdělená na dva řádky. */
  splitNumbers: string[];
  /** Text odstavců, kontextů a možností s mezerami (jen sloučené do jedné), v pořadí. */
  spaced: string[];
  /** Vložené výřezy: PNG (z data URI) a velikost, v jaké se zobrazí. */
  crops: Array<{ id: string; src: string; shownWidth: number; naturalWidth: number }>;
  layout: {
    overflowX: boolean;
    outsideOptions: number;
    overlaps: number;
    brokenImages: number;
    width: number;
    height: number;
  };
}

/**
 * Počká na písma a dekódování obrázků, aby se snímek stránky nepořídil v nedokončeném stavu:
 * všechna písma načtená, každý obrázek načtený a dekódovaný a dvě dokončená vykreslení.
 */
export async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const images = Array.from(document.images);
    await Promise.all(
      images.map(async (i) => {
        if (!i.complete) await new Promise((r) => i.addEventListener('load', r, { once: true }));
        await i.decode().catch(() => undefined);
      }),
    );
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  });
}

/** Nejvýše tolik snímků, než se vzdá hledání dvou shodných po sobě jdoucích. */
const MAX_CAPTURES = 6;

/**
 * Snímek otázky. První snímek po načtení stránky se někdy liší (rastrování se dokončí až po něm),
 * proto se zahodí. Chromium navíc výjimečně přeškáluje zmenšený výřez o jednu úroveň šedi v několika
 * pixelech jinak (zjištěno u jediného z 600 vykreslení při velké zátěži), proto se použije až snímek,
 * který se shoduje s předchozím (bajt po bajtu). Nestabilní vykreslení je chyba, ne tichý snímek.
 */
export async function snapshot(page: Page, path?: string): Promise<Buffer> {
  await settle(page);
  const target = page.locator('#question');
  await target.screenshot({ type: 'png' });
  let prev = await target.screenshot({ type: 'png' });
  for (let i = 1; i < MAX_CAPTURES; i++) {
    const cur = await target.screenshot({ type: 'png' });
    if (cur.equals(prev)) {
      if (path) await writeFile(path, cur);
      return cur;
    }
    prev = cur;
  }
  throw new Error('Vykreslení otázky není stabilní (po sobě jdoucí snímky se liší).');
}

/**
 * Přečte z vykresleného HTML to, co je v obrázku skutečně vidět: texty (bez mezer), formátování
 * po znacích, vzhled možností a geometrii (přetečení, překryv). Běží v prohlížeči.
 */
export async function extractRendered(page: Page): Promise<RenderedQuestion> {
  await defineNameHelper(page);
  return page.evaluate(() => {
    const ws = (t: string) =>
      t.replace(/[\s\u200b-\u200d\u2060-\u2064\ufeff]+/g, '').normalize('NFC');
    const fmt = (root: Element) => {
      const out = { text: '', italic: '', bold: '', underline: '' };
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const chars = ws(n.textContent ?? '');
        if (!chars) continue;
        const el = (n as Text).parentElement!;
        if (el.closest('.cols')) continue;
        const cs = getComputedStyle(el);
        out.text += chars;
        if (cs.fontStyle === 'italic' || cs.fontStyle === 'oblique') out.italic += chars;
        if (Number(cs.fontWeight) >= 600) out.bold += chars;
        let underlined = false;
        for (let e: Element | null = el; e && e !== root.parentElement; e = e.parentElement) {
          if (getComputedStyle(e).textDecorationLine.includes('underline')) underlined = true;
        }
        if (underlined) out.underline += chars;
      }
      return {
        ...out,
        mathy: !!root.querySelector('math'),
        columns: root.querySelector('.cols')
          ? (root.querySelector('.cols')!.textContent ?? '').replace(/\s+/g, '')
          : null,
        images: root.querySelectorAll('img').length,
        cropIds: Array.from(root.querySelectorAll('img[data-crop]')).map(
          (i) => i.getAttribute('data-crop') ?? '',
        ),
      };
    };
    const q = document.getElementById('question')!;
    const qr = q.getBoundingClientRect();
    const rect = (e: Element) => e.getBoundingClientRect();
    const styleOf = (li: Element) => {
      const sig = (e: Element) => {
        const c = getComputedStyle(e);
        return [
          c.fontWeight,
          c.fontSize,
          c.color,
          c.backgroundColor,
          c.borderTopWidth,
          c.borderRightWidth,
          c.borderBottomWidth,
          c.borderLeftWidth,
          c.outlineWidth,
          c.boxShadow,
          c.textDecorationLine,
        ].join('|');
      };
      const all = [li, ...Array.from(li.querySelectorAll('*'))].filter(
        (e) =>
          e.tagName.toLowerCase() !== 'math' &&
          !e.closest('math') &&
          !['i', 'em'].includes(e.tagName.toLowerCase()),
      );
      return [sig(li), ...new Set(all.slice(1).map(sig))].join(' ; ');
    };
    // Sonda glyfů: znak se vykreslí do canvasu stejným písmem (včetně záložních) a porovná se
    // s vykreslením znaku, který neexistuje (tofu). Prázdný výsledek je také chybějící glyf.
    const probe = (ch: string, family: string): string => {
      const c = document.createElement('canvas');
      c.width = 48;
      c.height = 48;
      const g = c.getContext('2d', { willReadFrequently: true })!;
      g.font = `32px ${family}`;
      g.textBaseline = 'top';
      g.fillText(ch, 4, 4);
      return Array.from(g.getImageData(0, 0, 48, 48).data).join(',');
    };
    const missingGlyphs: string[] = [];
    const seenChars = new Set<string>();
    const walk = document.createTreeWalker(q, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const el = (n as Text).parentElement!;
      const family = el.closest('math') ? 'math' : getComputedStyle(el).fontFamily;
      for (const ch of n.textContent ?? '') {
        const code = ch.charCodeAt(0);
        const combining = code >= 0x300 && code <= 0x36f;
        if (code < 128 || combining || /[\s\u200b-\u200d\u2060-\u2064\ufeff]/u.test(ch)) continue;
        const key = family + ch;
        if (seenChars.has(key)) continue;
        seenChars.add(key);
        const shown = probe(ch, family);
        const blank = !shown.split(',').some((v, i) => i % 4 === 3 && v !== '0');
        const tofu = ['\u{10FFFE}', '\u{FFFF}', '\u0378'].some((t) => probe(t, family) === shown);
        if (blank || tofu) missingGlyphs.push(ch);
      }
    }
    const splitNumbers: string[] = [];
    const numbers = document.createTreeWalker(q, NodeFilter.SHOW_TEXT);
    for (let n = numbers.nextNode(); n; n = numbers.nextNode())
      for (const m of (n.textContent ?? '').matchAll(
        /(?<![\d,.])\d{1,3}(?:[ \u00a0]\d{3})+(?!\d)/g,
      )) {
        const range = document.createRange();
        range.setStart(n, m.index);
        range.setEnd(n, m.index + m[0].length);
        const tops = Array.from(range.getClientRects()).map((r) => r.top);
        if (Math.max(...tops) - Math.min(...tops) > 4) splitNumbers.push(m[0]);
      }
    // Skrytý prvek (část společného výřezu jiného kontextu) nemá rozměry a nepočítá se.
    const children = Array.from(q.children).filter((e) => !(e as HTMLElement).hidden);
    let overlaps = 0;
    for (let i = 1; i < children.length; i++) {
      if (rect(children[i]!).top < rect(children[i - 1]!).bottom - 1) overlaps++;
    }
    const options = Array.from(q.querySelectorAll('li.option'));
    return {
      missingGlyphs: [...new Set(missingGlyphs)],
      contexts: Array.from(q.querySelectorAll(':scope > .context')).map((e) => ({
        id: e.getAttribute('data-ctx') ?? '',
        ...fmt(e),
      })),
      stem: Array.from(q.querySelectorAll(':scope > .stem-part')).map((e) => fmt(e)),
      headings: Array.from(q.querySelectorAll('p.heading')).map((e) => ({
        group: e.getAttribute('data-heading') ?? '',
        ...fmt(e),
      })),
      options: options.map((e) => {
        const text = e.querySelector('.text')!;
        return {
          label: e.getAttribute('data-label') ?? '',
          group: e.getAttribute('data-group') ?? '',
          style: styleOf(e),
          marks: Array.from(
            text.querySelectorAll(
              'b, strong, mark, font, table, fieldset, [style], [class], [bgcolor], [border]',
            ),
          )
            .filter((m) => !(m.tagName.toLowerCase() === 'img' && m.classList.contains('crop')))
            .map((m) => m.tagName.toLowerCase() + (m.hasAttribute('style') ? '[style]' : '')),
          ...fmt(text),
        };
      }),
      paragraphs: Array.from(q.querySelectorAll('p'))
        .filter((e) => !e.closest('li.option') && !e.closest('.cols') && !e.closest('table'))
        .map((e) => ws(e.textContent ?? ''))
        .filter((t) => t !== ''),
      splitNumbers,
      spaced: Array.from(q.querySelectorAll('p, li.option .text, .stem-part, .context'))
        .map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim())
        .filter((t) => t !== ''),
      crops: Array.from(q.querySelectorAll('img[data-crop]')).map((i) => ({
        id: i.getAttribute('data-crop') ?? '',
        src: i.getAttribute('src') ?? '',
        shownWidth: i.getBoundingClientRect().width,
        naturalWidth: (i as HTMLImageElement).naturalWidth,
      })),
      layout: {
        overflowX: q.scrollWidth > q.clientWidth + 1,
        outsideOptions: options.filter((e) => {
          const r = rect(e);
          return r.left < qr.left - 1 || r.right > qr.right + 1;
        }).length,
        overlaps,
        brokenImages: Array.from(q.querySelectorAll('img')).filter(
          (i) => !(i as HTMLImageElement).complete || (i as HTMLImageElement).naturalWidth === 0,
        ).length,
        width: qr.width,
        height: qr.height,
      },
    };
  });
}
