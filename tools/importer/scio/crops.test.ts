// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { finalizeCrops, planQuestion, type CropGeometry, type CropSpec } from './crops';
import type { GrayPage, Rect } from './figures';
import { InkGrid } from './inkgrid';
import type { LayoutPage, TextRun } from './layout';
import { components, strokeStats, type Img } from './verify/pixels';

/* Syntetická stránka v odstínech šedi (NE oficiální obsah): jen geometrie pro dotazy nad pixely. */

const SCALE = 3;
const PAGE_W = 200;
const PAGE_H = 100;

/** Stránka 200 × 100 b; `draw` kreslí obdélníky v bodech PDF (y nahoru). */
function page(draw: (box: (r: Rect) => void) => void): InkGrid {
  const width = PAGE_W * SCALE;
  const height = PAGE_H * SCALE;
  const gray = new Uint8Array(width * height).fill(255);
  draw((r) => {
    const x0 = Math.round(r.x0 * SCALE);
    const x1 = Math.round(r.x1 * SCALE);
    const y0 = Math.round((PAGE_H - r.y1) * SCALE);
    const y1 = Math.round((PAGE_H - r.y0) * SCALE);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) gray[y * width + x] = 0;
  });
  const gp: GrayPage = { page: 1, scale: SCALE, width, height, gray };
  return new InkGrid(gp, PAGE_H);
}

const R = (x0: number, y0: number, x1: number, y1: number): Rect => ({ x0, y0, x1, y1 });

describe('InkGrid: dotazy nad vykreslenou stránkou', () => {
  const grid = page((box) => {
    box(R(20, 40, 60, 41)); // zlomková čára
    box(R(35, 45, 45, 55)); // čitatel
    box(R(35, 25, 45, 35)); // jmenovatel
  });

  it('bbox vrací ohraničení inkoustu v bodech PDF', () => {
    const b = grid.bbox(R(0, 0, 200, 100))!;
    expect(b.x0).toBeCloseTo(20, 1);
    expect(b.x1).toBeCloseTo(60, 1);
    expect(b.y0).toBeCloseTo(25, 1);
    expect(b.y1).toBeCloseTo(55, 1);
    expect(grid.bbox(R(100, 0, 200, 100))).toBeNull();
  });

  it('touchesBorder pozná znak nebo čáru useknutou okrajem oblasti', () => {
    // oblast končí uprostřed čitatele (zlomek useknutý shora)
    expect(grid.touchesBorder(R(10, 20, 70, 50))).toBe(true);
    // oblast s volným okrajem
    expect(grid.touchesBorder(R(10, 20, 70, 60))).toBe(false);
    // oblast končí uprostřed zlomkové čáry (útržek čáry)
    expect(grid.touchesBorder(R(30, 20, 70, 60))).toBe(true);
  });

  it('freeSides: strana, na které inkoust doléhá, není volná', () => {
    const tight = grid.freeSides(R(20, 25, 60, 55));
    expect(tight).toEqual({ left: false, right: false, top: false, bottom: false });
    const loose = grid.freeSides(R(18, 23, 62, 57));
    expect(loose).toEqual({ left: true, right: true, top: true, bottom: true });
  });

  it('bands najde bílé pásmo mezi čitatelem a čarou i mezi čarou a jmenovatelem', () => {
    const bands = grid.bands(15, 65, 60, 20, [], 1);
    expect(bands.map((b) => [Math.round(b.top), Math.round(b.bottom)])).toEqual([
      [60, 55],
      [45, 41],
      [40, 35],
      [25, 20],
    ]);
  });

  it('masky vyřadí zamaskovaný inkoust (rámeček odpovědi) z výpočtu', () => {
    const framed = page((box) => {
      box(R(10, 10, 90, 11)); // spodní hrana rámečku
      box(R(30, 30, 50, 40)); // výraz uvnitř
    });
    expect(framed.bbox(R(0, 0, 100, 100))!.y0).toBeCloseTo(10, 1);
    expect(framed.bbox(R(0, 0, 100, 100), [R(9, 9.5, 91, 11.5)])!.y0).toBeCloseTo(30, 1);
  });

  it('coverage: podíl sloupců a řádků s inkoustem', () => {
    expect(grid.coverage(R(20, 25, 60, 55), 'columns')).toBe(1);
    expect(grid.coverage(R(20, 25, 60, 55), 'rows')).toBeCloseTo(0.7, 1); // 21 z 30 b: bez dvou bílých mezer
  });
});

describe('InkGrid.edgeLines: zbytek rámečku odpovědi podél kraje obsahu', () => {
  it('zlomek (čára uprostřed) ani prostý výraz nemají čáru na kraji', () => {
    const grid = page((box) => {
      box(R(20, 40, 60, 41));
      box(R(35, 45, 45, 55));
      box(R(35, 25, 45, 35));
    });
    expect(grid.edgeLines(R(10, 20, 70, 60))).toEqual([]);
  });

  it('nezamaskovaná strana rámečku (levá nebo dolní) se pozná', () => {
    const left = page((box) => {
      box(R(10, 20, 11, 60)); // zbytek levé hrany rámečku
      box(R(30, 30, 50, 50));
    });
    expect(left.edgeLines(R(5, 15, 80, 65))).toEqual(['left']);
    const bottom = page((box) => {
      box(R(10, 20, 80, 21)); // zbytek spodní hrany
      box(R(30, 30, 50, 50));
    });
    expect(bottom.edgeLines(R(5, 15, 85, 65))).toEqual(['bottom']);
  });

  it('finalizeCrops: svislá čára podél kraje projde jen jako znak „|“ (nebo část grafu)', () => {
    const spec = (roi: Rect, extra: Partial<CropSpec> = {}): CropSpec => ({
      role: 'option',
      page: 1,
      roi,
      masks: [],
      alt: 'test',
      ...extra,
    });
    const one = page((box) => {
      box(R(10, 20, 11, 60));
      box(R(30, 30, 50, 50));
    });
    const [single] = finalizeCrops(one, [spec(R(5, 15, 80, 65))], { common: false });
    expect(single).toHaveProperty('problem');
    // i s jedním znakem „|“ prochází (absolutní hodnota) a graf svislé čáry také
    const [glyph] = finalizeCrops(one, [spec(R(5, 15, 80, 65), { barGlyph: true })], {
      common: false,
    });
    expect(glyph).not.toHaveProperty('problem');
    const both = page((box) => {
      box(R(30, 20, 31, 60));
      box(R(60, 20, 61, 60));
      box(R(40, 35, 50, 45));
    });
    // dvojice nakreslených čar po stranách bez znaku už neprojde (zbytek rámečku)
    const [pair] = finalizeCrops(both, [spec(R(25, 15, 66, 65))], { common: false });
    expect(pair).toHaveProperty('problem');
    const [abs] = finalizeCrops(both, [spec(R(25, 15, 66, 65), { barGlyph: true })], {
      common: false,
    });
    expect(abs).not.toHaveProperty('problem');
    const [graph] = finalizeCrops(both, [spec(R(25, 15, 66, 65), { graphic: true })], {
      common: false,
    });
    expect(graph).not.toHaveProperty('problem');
  });
});

describe('planQuestion: svislá čára u výrazu možnosti', () => {
  const W = 595;
  const H = 842;
  const run = (str: string, x: number, y: number, o: Partial<TextRun> = {}): TextRun => ({
    str,
    x,
    y,
    w: str.length * 5,
    size: 10,
    font: 'TimesNewRomanPSMT',
    bold: false,
    italic: false,
    symbol: false,
    ...o,
  });
  interface Setup {
    /** Svislé čáry nakreslené jako tvary (levá, pravá hrana výrazu u možnosti B). */
    drawnBars?: boolean;
    /** Svislé čáry jako znak „|“ v textu. */
    barGlyphs?: boolean;
    boldOption?: number;
  }
  function build(o: Setup) {
    const labels = ['A', 'B', 'C', 'D'];
    const runs: TextRun[] = [run('Zadání otázky', 31, 700)];
    const rects: Rect[] = [R(31, 699, 90, 708)];
    const fills: LayoutPage['fills'] = [];
    labels.forEach((l, i) => {
      const y = 660 - i * 30;
      runs.push(run(`(${l})`, 31, y, { bold: true, font: 'TimesNewRomanPS-BoldMT' }));
      rects.push(R(31, y, 45, y + 7));
      const barred = i === 1 && (o.drawnBars || o.barGlyphs);
      const x = barred ? 70 : 60;
      if (o.barGlyphs && barred) {
        runs.push(run('|', 62, y - 2, { symbol: true }));
        runs.push(run('x', 70, y, { italic: true, symbol: true }));
        runs.push(run('|', 78, y - 2, { symbol: true }));
        rects.push(R(63, y - 2, 64, y + 9), R(79, y - 2, 80, y + 9), R(70, y, 76, y + 7));
      } else {
        runs.push(
          run(String(i + 1), x, y, { symbol: true, bold: o.boldOption === i, italic: false }),
        );
        rects.push(R(x, y, x + 5, y + 7));
      }
      if (o.drawnBars && barred) {
        for (const bx of [62, 80]) {
          fills.push({
            box: { x0: bx, y0: y - 2, x1: bx + 0.5, y1: y + 9 },
            color: '#000000',
            rect: true,
          });
          rects.push(R(bx, y - 2, bx + 1, y + 9));
        }
      }
    });
    const layout: LayoutPage = {
      page: 1,
      width: W,
      height: H,
      runs,
      fills,
      strokes: [],
      images: [],
    };
    const grid = (() => {
      const width = W * SCALE;
      const height = H * SCALE;
      const gray = new Uint8Array(width * height).fill(255);
      for (const r of rects)
        for (let y = Math.round((H - r.y1) * SCALE); y < Math.round((H - r.y0) * SCALE); y++)
          for (let x = Math.round(r.x0 * SCALE); x < Math.round(r.x1 * SCALE); x++)
            gray[y * width + x] = 0;
      return new InkGrid({ page: 1, scale: SCALE, width, height, gray }, H);
    })();
    return { layout, grid };
  }
  const plan = (o: Setup) => {
    const { layout, grid } = build(o);
    return planQuestion(layout, grid, { x0: 29, x1: 290, y0: 540, y1: 720 }, 'Otázka');
  };

  it('bez svislých čar: výřezy možností bez problémů', () => {
    const p = plan({});
    expect(p.problems).toEqual([]);
    expect(p.optionCrops?.flat()).toHaveLength(4);
  });

  it('absolutní hodnota zapsaná znakem „|“ je povolená', () => {
    const p = plan({ barGlyphs: true });
    expect(p.problems).toEqual([]);
    expect(p.optionCrops!.flat().some((c) => c.barGlyph)).toBe(true);
  });

  it('nakreslená svislá čára, která není znakem, je problém (REVIEW, výřez se nepoužije)', () => {
    const p = plan({ drawnBars: true });
    expect(p.problems.join(' ')).toMatch(/svislá čára/);
  });

  it('tučný výraz u jedné možnosti: všechny možnosti se kreslí znovu z dat PDF netučně', () => {
    const p = plan({ boldOption: 2 });
    expect(p.problems).toEqual([]);
    const crops = p.optionCrops!.flat();
    expect(crops.every((c) => c.redraw && !c.bold)).toBe(true);
    for (const c of crops) {
      expect(c.redraw!.spec.runs.every((r) => !('bold' in r))).toBe(true);
      expect(c.redraw!.canvas.x0).toBe(crops[0]!.redraw!.canvas.x0);
    }
  });
});

describe('InkGrid.linked: patří dvě oblasti k jedné tabulce nebo grafice?', () => {
  it('souvislá čára přes mezeru spojuje oblasti vedle sebe i nad sebou', () => {
    const grid = page((box) => {
      box(R(10, 40, 30, 60)); // vlevo
      box(R(34, 40, 54, 60)); // vpravo
      box(R(30, 49, 34, 51)); // spojnice
    });
    expect(grid.linked(R(10, 40, 30, 60), R(34, 40, 54, 60))).toBe(true);
  });

  it('bez spojnice nejsou oblasti spojené', () => {
    const grid = page((box) => {
      box(R(10, 40, 30, 60));
      box(R(34, 40, 54, 60));
    });
    expect(grid.linked(R(10, 40, 30, 60), R(34, 40, 54, 60))).toBe(false);
  });

  it('svislá spojnice mezi horní a dolní polovinou tabulky', () => {
    const grid = page((box) => {
      box(R(10, 60, 50, 80));
      box(R(10, 30, 50, 50));
      box(R(29, 50, 31, 60));
    });
    expect(grid.linked(R(10, 60, 50, 80), R(10, 30, 50, 50))).toBe(true);
  });
});

describe('finalizeCrops: přesné hranice výřezu z pixelů', () => {
  const spec = (roi: Rect, masks: Rect[] = []): CropSpec => ({
    role: 'option',
    page: 1,
    roi,
    masks,
    alt: 'test',
  });

  it('výřez = ohraničení obsahu + shodný okraj; rámeček odpovědi se maskuje', () => {
    const grid = page((box) => {
      box(R(10, 10, 90, 11)); // spodní hrana rámečku (maska)
      box(R(30, 30, 50, 31)); // zlomková čára výrazu (zůstává)
      box(R(35, 33, 45, 40));
      box(R(35, 21, 45, 28));
    });
    const [g] = finalizeCrops(grid, [spec(R(5, 5, 95, 45), [R(9, 9.5, 91, 11.5)])], {
      common: false,
    });
    expect('problem' in g!).toBe(false);
    const geo = g as CropGeometry;
    expect(geo.ink.x0).toBeCloseTo(30, 1);
    expect(geo.ink.y0).toBeCloseTo(21, 1);
    expect(geo.region.x0).toBeLessThan(geo.ink.x0);
    expect(geo.region.y1).toBeGreaterThan(geo.ink.y1);
  });

  it('obsah dotýkající se hranice oblasti zájmu je problém (možný útržek), ne výřez', () => {
    const grid = page((box) => box(R(30, 30, 50, 60)));
    const [g] = finalizeCrops(grid, [spec(R(20, 20, 60, 45))], { common: false });
    expect(g).toHaveProperty('problem');
  });

  it('sada možností má stejný okraj a společný levý okraj', () => {
    const grid = page((box) => {
      box(R(30, 70, 40, 78));
      box(R(36, 50, 52, 58));
      box(R(33, 30, 45, 38));
    });
    const out = finalizeCrops(
      grid,
      [spec(R(25, 66, 90, 82)), spec(R(25, 46, 90, 62)), spec(R(25, 26, 90, 42))],
      { common: true },
    ) as CropGeometry[];
    expect(new Set(out.map((o) => o.pad)).size).toBe(1);
    expect(new Set(out.map((o) => o.region.x0.toFixed(2))).size).toBe(1);
  });

  it('prázdná oblast je problém', () => {
    const grid = page(() => undefined);
    const [g] = finalizeCrops(grid, [spec(R(10, 10, 50, 50))], { common: false });
    expect(g).toHaveProperty('problem');
  });
});

describe('pixely výřezů: komponenty a tloušťka tahů', () => {
  const img = (w: number, h: number, draw: (set: (x: number, y: number) => void) => void): Img => {
    const data = new Uint8Array(w * h).fill(255);
    draw((x, y) => {
      data[y * w + x] = 0;
    });
    return { width: w, height: h, data };
  };

  it('components najde samostatné znaky včetně malého exponentu', () => {
    const im = img(40, 20, (set) => {
      for (let y = 8; y < 18; y++) for (let x = 5; x < 12; x++) set(x, y);
      for (let y = 2; y < 6; y++) for (let x = 14; x < 18; x++) set(x, y);
    });
    expect(components(im, 3)).toHaveLength(2);
  });

  it('strokeStats rozliší tenké a tučné tahy', () => {
    const thin = img(60, 30, (set) => {
      for (let x = 5; x < 55; x += 6) for (let y = 5; y < 25; y++) set(x, y);
    });
    const bold = img(60, 30, (set) => {
      for (let x = 5; x < 55; x += 6)
        for (let y = 5; y < 25; y++) for (let d = 0; d < 3; d++) set(x + d, y);
    });
    expect(strokeStats(bold).avg).toBeGreaterThan(strokeStats(thin).avg + 1);
  });
});

describe('planQuestion + finalizeCrops: svislá čára u výrazu v zadání', () => {
  const W = 595;
  const H = 842;
  const run = (str: string, x: number, y: number, o: Partial<TextRun> = {}): TextRun => ({
    str,
    x,
    y,
    w: str.length * 5,
    size: 10,
    font: 'TimesNewRomanPSMT',
    bold: false,
    italic: false,
    symbol: false,
    ...o,
  });
  interface Setup {
    /** Dvě nakreslené svislé čáry kolem „y“ (absolutní hodnota nakreslená tvary). */
    drawnBars?: boolean;
    /** Jedna nakreslená svislá čára. */
    oneBar?: boolean;
    /** Svislé čáry jako znak „|“ v textu. */
    barGlyphs?: boolean;
    /** Svislé čáry tvoří okraje tabulky (dotýkají se vodorovných čar). */
    table?: boolean;
    /** Znak „|“ v textu a vedle něj nakreslená svislá čára. */
    glyphAndBar?: boolean;
    /** Dvojice čar stejné výšky, polohy a tloušťky kolem samostatného běhu „y“ (absolutní hodnota). */
    absPair?: boolean;
    /** Totéž, ale druhá čára je kratší. */
    unevenPair?: boolean;
    /** Totéž, ale druhá čára je tlustší. */
    thickPair?: boolean;
    /** Dvojice čar a mezi nimi žádný text (výraz nebo jeho část je mimo). */
    emptyPair?: boolean;
    /** Šikmá čára (odmocnina) daleko od nakreslené svislé čáry. */
    farOblique?: boolean;
    /** Šikmá čára přímo u nakreslené svislé čáry (součást obrázku). */
    nearOblique?: boolean;
  }
  function build(o: Setup) {
    const runs: TextRun[] = [];
    const rects: Rect[] = [];
    const fills: LayoutPage['fills'] = [];
    const rect = (r: Rect, thin = false) => {
      fills.push({ box: r, color: '#000000', rect: true });
      rects.push(thin ? { ...r, x1: r.x1 + 0.5, y1: r.y1 + 0.5 } : r);
    };
    // výraz zadání je ze symbolových znaků: výřez
    runs.push(run('x+', 31, 700, { symbol: true }));
    rects.push(R(31, 700, 41, 707));
    if (o.barGlyphs || o.glyphAndBar) {
      runs.push(run('|', 44, 698, { symbol: true }), run('y', 49, 700, { symbol: true }));
      runs.push(run('|', 56, 698, { symbol: true }), run('=10', 60, 700, { symbol: true }));
      rects.push(
        R(45, 698, 46, 709),
        R(49, 700, 54, 707),
        R(57, 698, 58, 709),
        R(60, 700, 75, 707),
      );
    } else if (o.absPair || o.unevenPair || o.thickPair) {
      runs.push(run('y', 49, 700, { symbol: true }), run('=10', 60, 700, { symbol: true }));
      rects.push(R(49, 700, 54, 707), R(60, 700, 75, 707));
    } else if (o.emptyPair) {
      runs.push(run('y=10', 60, 700, { symbol: true }));
      rects.push(R(60, 700, 85, 707));
    } else {
      runs.push(run('y=10', 49, 700, { symbol: true }));
      rects.push(R(49, 700, 74, 707));
    }
    if (o.drawnBars || o.table) {
      for (const bx of [44, 57]) rect({ x0: bx, y0: 698, x1: bx + 0.5, y1: 709 }, true);
    }
    if (o.absPair)
      for (const bx of [44, 57]) rect({ x0: bx, y0: 698, x1: bx + 0.5, y1: 709 }, true);
    if (o.unevenPair) {
      rect({ x0: 44, y0: 698, x1: 44.5, y1: 709 }, true);
      rect({ x0: 57, y0: 698, x1: 57.5, y1: 705 }, true);
    }
    if (o.thickPair) {
      rect({ x0: 44, y0: 698, x1: 44.5, y1: 709 }, true);
      rect({ x0: 57, y0: 698, x1: 58, y1: 709 }, true);
    }
    if (o.emptyPair)
      for (const bx of [44, 57]) rect({ x0: bx, y0: 698, x1: bx + 0.5, y1: 709 }, true);
    if (o.oneBar) rect({ x0: 44, y0: 698, x1: 44.5, y1: 709 }, true);
    if (o.glyphAndBar) rect({ x0: 80, y0: 698, x1: 80.5, y1: 709 }, true);
    if (o.farOblique || o.nearOblique) rect({ x0: 80, y0: 698, x1: 80.5, y1: 709 }, true);
    const strokes: LayoutPage['strokes'] = [];
    if (o.farOblique) strokes.push({ x0: 40, y0: 700, x1: 44, y1: 709, width: 0.5, dashed: false });
    if (o.nearOblique)
      strokes.push({ x0: 77, y0: 700, x1: 81, y1: 709, width: 0.5, dashed: false });
    if (o.table) {
      for (const hy of [698, 709]) rect({ x0: 44, y0: hy, x1: 57.5, y1: hy + 0.5 }, true);
    }
    ['A', 'B', 'C', 'D'].forEach((l, i) => {
      const y = 660 - i * 22;
      runs.push(run(`(${l})`, 31, y, { bold: true, font: 'TimesNewRomanPS-BoldMT' }));
      runs.push(run('Možnost', 60, y));
      rects.push(R(31, y, 45, y + 7), R(60, y, 95, y + 7));
    });
    const layout: LayoutPage = {
      page: 1,
      width: W,
      height: H,
      runs,
      fills,
      strokes,
      images: [],
    };
    const width = W * SCALE;
    const height = H * SCALE;
    const gray = new Uint8Array(width * height).fill(255);
    for (const r of rects)
      for (let y = Math.round((H - r.y1) * SCALE); y < Math.round((H - r.y0) * SCALE); y++)
        for (let x = Math.round(r.x0 * SCALE); x < Math.round(r.x1 * SCALE); x++)
          gray[y * width + x] = 0;
    return { layout, grid: new InkGrid({ page: 1, scale: SCALE, width, height, gray }, H) };
  }
  const stemCrops = (o: Setup) => {
    const { layout, grid } = build(o);
    const p = planQuestion(layout, grid, { x0: 29, x1: 290, y0: 560, y1: 735 }, 'Otázka');
    const crops = p.stem.flatMap((u) => (u.kind === 'crop' ? [u.crop] : []));
    const geo = finalizeCrops(grid, crops, { common: false });
    return { p, crops, geo };
  };

  it('výraz bez svislých čar: výřez zadání prochází', () => {
    const { p, crops, geo } = stemCrops({});
    expect(p.problems).toEqual([]);
    expect(crops).toHaveLength(1);
    expect(crops[0]!.drawnBar).toBe(false);
    expect(geo.every((g) => !('problem' in g))).toBe(true);
  });

  it('dvě čáry, mezi kterými není celý výraz: REVIEW, výřez se nepoužije', () => {
    const { crops, geo } = stemCrops({ drawnBars: true });
    expect(crops[0]!.drawnBar).toBe(true);
    expect(geo.map((g) => ('problem' in g ? g.problem : '')).join(' ')).toMatch(/svislá čára/);
  });

  it('absolutní hodnota nakreslená dvojicí čar (stejná výška, poloha a tloušťka kolem výrazu): povolená', () => {
    const { p, crops, geo } = stemCrops({ absPair: true });
    expect(p.problems).toEqual([]);
    expect(crops[0]!.drawnBar).toBe(false);
    expect(geo.every((g) => !('problem' in g))).toBe(true);
  });

  it('dvojice čar různé výšky: REVIEW', () => {
    expect(stemCrops({ unevenPair: true }).crops[0]!.drawnBar).toBe(true);
  });

  it('dvojice čar různé tloušťky: REVIEW', () => {
    expect(stemCrops({ thickPair: true }).crops[0]!.drawnBar).toBe(true);
  });

  it('dvojice čar bez textu mezi nimi: REVIEW', () => {
    expect(stemCrops({ emptyPair: true }).crops[0]!.drawnBar).toBe(true);
  });

  it('jedna nakreslená svislá čára: REVIEW, výřez se nepoužije', () => {
    const { crops, geo } = stemCrops({ oneBar: true });
    expect(crops[0]!.drawnBar).toBe(true);
    expect(geo.map((g) => ('problem' in g ? g.problem : '')).join(' ')).toMatch(/svislá čára/);
  });

  it('skutečná absolutní hodnota zapsaná znakem „|“ je povolená', () => {
    const { p, crops, geo } = stemCrops({ barGlyphs: true });
    expect(p.problems).toEqual([]);
    expect(crops[0]!.drawnBar).toBe(false);
    expect(geo.every((g) => !('problem' in g))).toBe(true);
  });

  it('skutečný znak „|“ a vedle něj nakreslená svislá čára: REVIEW (znak čáru neomlouvá)', () => {
    const { crops, geo } = stemCrops({ glyphAndBar: true });
    expect(crops[0]!.drawnBar).toBe(true);
    expect(geo.map((g) => ('problem' in g ? g.problem : '')).join(' ')).toMatch(/svislá čára/);
  });

  it('šikmá čára daleko od nakreslené svislé čáry ji neomlouvá: REVIEW', () => {
    const { crops } = stemCrops({ farOblique: true });
    expect(crops[0]!.drawnBar).toBe(true);
  });

  it('svislá čára přímo u šikmé čáry (součást obrázku) je povolená', () => {
    const { crops } = stemCrops({ nearOblique: true });
    expect(crops[0]!.drawnBar).toBe(false);
  });

  it('svislé čáry, které jsou okraji tabulky (dotýkají se vodorovných čar), jsou povolené', () => {
    const { crops } = stemCrops({ table: true });
    expect(crops[0]!.drawnBar).toBe(false);
  });
});

describe('planQuestion: zarovnání řádků se značkou odstavce', () => {
  const W = 595;
  const H = 842;
  const run = (str: string, x: number, y: number, w: number): TextRun => ({
    str,
    x,
    y,
    w,
    size: 10,
    font: 'ArialMT',
    bold: false,
    italic: false,
    symbol: false,
  });
  const plan = (second: { x: number; w: number }) =>
    planOf([
      run('Je jednociferné číslo prvočíslo, když nejde o číslo složené?', 31, 720, 254),
      run('Tvrzení (1) Číslo není dělitelné ani dvěma, ani třemi.', 42, 700, 158),
      // střed druhého řádku leží přesně ve středu oblasti (jako vycentrovaný text)
      run('Tvrzení (2) Číslo není dělitelné ani třemi, ani čtyřmi.', second.x, 680, second.w),
    ]);
  const planOf = (stem: TextRun[]) => {
    const runs = [...stem];
    ['A', 'B', 'C', 'D'].forEach((l, i) => {
      const y = 640 - i * 22;
      runs.push(run(`(${l})`, 31, y, 14), run('Možnost', 60, y, 35));
    });
    const layout: LayoutPage = {
      page: 1,
      width: W,
      height: H,
      runs,
      fills: [],
      strokes: [],
      images: [],
    };
    const width = W * SCALE;
    const height = H * SCALE;
    const grid = new InkGrid(
      { page: 1, scale: SCALE, width, height, gray: new Uint8Array(width * height).fill(255) },
      H,
    );
    return planQuestion(layout, grid, { x0: 29, x1: 290, y0: 560, y1: 735 }, 'Otázka');
  };
  const texts = (p: ReturnType<typeof plan>) =>
    p.stem.flatMap((u) => (u.kind === 'text' ? [u] : []));

  it('řádek „Tvrzení (n)“ s odsazením se nikdy nevycentruje, ani když vychází doprostřed', () => {
    // střed = (31 + 285) / 2 = 158; řádek od 42 do 274 má střed 158
    const t = texts(plan({ x: 42, w: 232 }));
    const tvrzeni = t.filter((u) => /^Tvrzení/.test(u.paragraph.map((i) => i.text).join('')));
    expect(tvrzeni).toHaveLength(2);
    for (const u of tvrzeni) {
      expect(u.align).toBe('left');
      expect(u.indent).toBeCloseTo(11, 0);
    }
  });

  it('číslované tvrzení na dvou řádcích je jeden textový odstavec, ne dva ani výřez', () => {
    const t = texts(
      planOf([
        run('Která z následujících tvrzení vyplývají z uvedeného textu?', 31, 720, 254),
        run('1. Různorodost organismů v některých', 37, 704, 223),
        run('ledovcích je nečekaně velká.', 45.5, 692, 120),
        run('2. Druhé tvrzení je krátké a', 37, 680, 214),
        run('pokračuje také.', 45.5, 668, 60),
      ]),
    ).map((u) => ({ text: u.paragraph.map((i) => i.text).join(''), indent: Math.round(u.indent) }));
    expect(t.slice(1)).toEqual([
      { text: '1. Různorodost organismů v některých ledovcích je nečekaně velká.', indent: 6 },
      { text: '2. Druhé tvrzení je krátké a pokračuje také.', indent: 6 },
    ]);
  });
});
