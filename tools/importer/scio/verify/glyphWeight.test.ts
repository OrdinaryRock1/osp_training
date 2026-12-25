// @vitest-environment node
import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchBrowser } from '../../render';
import { buildLines, inlinesFor } from '../structure';
import type { TextRun } from '../layout';
import { checkGlyphWeights, type GlyphImage } from './glyphWeight';
import { joinSplitCompounds } from './poppler';

/** Nakreslí výraz po znacích do políček; `heavy` jsou indexy tučných znaků. */
async function draw(browser: Browser, text: string, heavy: number[] = []): Promise<GlyphImage> {
  const page = await browser.newPage();
  const scale = 3;
  const [cell, height] = [12, 14];
  const chars = [...text];
  const data = await page.evaluate(
    ([chars, heavy, scale, cell, height]) => {
      const el = document.createElement('canvas');
      el.width = chars.length * cell * scale;
      el.height = height * scale;
      const ctx = el.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, el.width, el.height);
      ctx.fillStyle = '#000';
      chars.forEach((ch, i) => {
        ctx.font = `${heavy.includes(i) ? 'bold ' : ''}${10 * scale}px "Times New Roman", serif`;
        ctx.fillText(ch, (i * cell + 2) * scale, 11 * scale);
      });
      const d = ctx.getImageData(0, 0, el.width, el.height).data;
      return Array.from({ length: d.length / 4 }, (_, i) => d[4 * i]!);
    },
    [chars, heavy, scale, cell, height] as const,
  );
  await page.close();
  const width = chars.length * cell * scale;
  return {
    img: { width, height: height * scale, data: Uint8Array.from(data) },
    region: { x0: 0, x1: chars.length * cell, y0: 0, y1: height },
    runs: chars.map((str, i) => ({ str, x: i * cell, w: cell, y0: 0, y1: height })),
  };
}

describe('síla tahů stejných znaků mezi možnostmi', () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await launchBrowser();
  }, 60_000);
  afterAll(() => browser?.close(), 60_000);

  const options = ['m=v+3', 'm=v−3', 'm=3+v', 'm=v+s'];

  it('stejně vysázené možnosti projdou', async () => {
    const images = await Promise.all(options.map((t) => draw(browser, t)));
    expect(checkGlyphWeights(images)).toEqual([]);
  });

  for (const [name, index] of [
    ['znaménko', 1],
    ['číslice', 4],
    ['písmeno', 2],
  ] as const)
    it(`jediný tučný znak (${name}) v jedné možnosti je FAIL a nález možnost nejmenuje`, async () => {
      const images = await Promise.all(
        options.map((t, i) => draw(browser, t, i === 1 ? [index] : [])),
      );
      const found = checkGlyphWeights(images);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ check: 'glyph-weight', level: 'FAIL' });
      expect(found[0]!.message).not.toMatch(/[A-H]\)|možnost [A-H]\b/);
    });

  it('rozdíl uvnitř výrazu, který mají všechny možnosti, není chyba', async () => {
    const images = await Promise.all(['a=b=1', 'c=d=2', 'e=f=4'].map((t) => draw(browser, t, [1])));
    expect(checkGlyphWeights(images)).toEqual([]);
  });
});

describe('složené slovo rozdělené ve spojovníku', () => {
  const run = (str: string, y: number): TextRun => ({
    str,
    x: 10,
    y,
    w: 5 * str.length,
    size: 10,
    font: 'x',
    bold: false,
    italic: false,
    symbol: false,
  });
  const textOf = (a: string, b: string) =>
    inlinesFor(buildLines([run(a, 100), run(b, 88)]), [], true)
      .map((p) => p.text)
      .join('');
  it('má jeden spojovník a žádnou mezeru; záporné číslo ani pomlčka se nemění', () => {
    expect(textOf('negenetickým, kulturně-', '-sociálním faktorům')).toBe(
      'negenetickým, kulturně-sociálním faktorům',
    );
    expect(textOf('hodnota x', '-y je menší')).toBe('hodnota x -y je menší');
  });
  it('totéž platí pro text z Poppleru', () => {
    expect(joinSplitCompounds('kulturně-\n-sociálním a-\nb\n- 5')).toBe(
      'kulturně-sociálním a-\nb\n- 5',
    );
  });
});
