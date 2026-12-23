import type { GrayPage, Rect } from './figures';

/** Pixel je „inkoust“, je-li tmavší než tato hodnota (světle šedé vyhlazení okrajů se počítá). */
export const INK = 215;

export interface Band {
  /** Horní a dolní okraj pásma bílého místa v bodech PDF (osa y nahoru). */
  top: number;
  bottom: number;
}

/**
 * Dotazy nad vykreslenou stránkou v souřadnicích PDF (body, osa y nahoru). Převod na pixely
 * je stejný jako ve výřezu (`PdfRenderer.crop`), takže oblast určená zde je přesně ta, která se vyřízne.
 */
export class InkGrid {
  readonly scale: number;
  private readonly heightPx: number;
  constructor(
    private readonly gp: GrayPage,
    pageHeightPt: number,
  ) {
    this.scale = gp.scale;
    this.heightPx = pageHeightPt * gp.scale;
  }

  /** Pixelový obdélník [x0,x1) × [y0,y1) odpovídající oblasti v bodech. */
  rectPx(r: Rect): { x0: number; x1: number; y0: number; y1: number } {
    return {
      x0: Math.round(r.x0 * this.scale),
      x1: Math.round(r.x1 * this.scale),
      y0: Math.round(this.heightPx - r.y1 * this.scale),
      y1: Math.round(this.heightPx - r.y0 * this.scale),
    };
  }

  /** Maska se zaokrouhluje ven, stejně jako při zabílení ve výřezu. */
  maskPx(m: Rect): { x0: number; x1: number; y0: number; y1: number } {
    return {
      x0: Math.floor(m.x0 * this.scale),
      x1: Math.ceil(m.x1 * this.scale),
      y0: Math.floor(this.heightPx - m.y1 * this.scale),
      y1: Math.ceil(this.heightPx - m.y0 * this.scale),
    };
  }

  private ink(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= this.gp.width || y >= this.gp.height) return false;
    return this.gp.gray[y * this.gp.width + x]! < INK;
  }

  private masked(x: number, y: number, masks: Array<ReturnType<InkGrid['maskPx']>>): boolean {
    return masks.some((m) => x >= m.x0 && x < m.x1 && y >= m.y0 && y < m.y1);
  }

  private inkAt(x: number, y: number, masks: Array<ReturnType<InkGrid['maskPx']>>): boolean {
    return this.ink(x, y) && !this.masked(x, y, masks);
  }

  /** Ohraničení inkoustu v oblasti (bez zamaskovaných míst), v bodech PDF; `null`, je-li oblast prázdná. */
  bbox(region: Rect, masks: Rect[] = []): Rect | null {
    const r = this.rectPx(region);
    const ms = masks.map((m) => this.maskPx(m));
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let y = Math.max(0, r.y0); y < Math.min(this.gp.height, r.y1); y++) {
      for (let x = Math.max(0, r.x0); x < Math.min(this.gp.width, r.x1); x++) {
        if (!this.inkAt(x, y, ms)) continue;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    if (x0 === Infinity) return null;
    return {
      x0: x0 / this.scale,
      x1: (x1 + 1) / this.scale,
      y0: (this.heightPx - (y1 + 1)) / this.scale,
      y1: (this.heightPx - y0) / this.scale,
    };
  }

  /**
   * Souvislé přímky podél krajů obsahu v oblasti: strana, na které inkoust tvoří (téměř) celou
   * stranu ohraničení obsahu (nejméně 85 % délky) v tloušťce nejvýše 2 b a za ní je ještě další obsah.
   * Takto vypadá zbytek rámečku odpovědi, který se nezamaskoval. Zlomková čára ani odmocnina
   * podél kraje neleží (nad ní a pod ní je obsah).
   */
  edgeLines(region: Rect, masks: Rect[] = []): Array<'left' | 'right' | 'top' | 'bottom'> {
    const r = this.rectPx(region);
    const ms = masks.map((m) => this.maskPx(m));
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let y = Math.max(0, r.y0); y < Math.min(this.gp.height, r.y1); y++)
      for (let x = Math.max(0, r.x0); x < Math.min(this.gp.width, r.x1); x++)
        if (this.inkAt(x, y, ms)) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
    if (x0 === Infinity) return [];
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    const maxThick = Math.ceil(2 * this.scale);
    const rowFull = (y: number) => {
      let n = 0;
      for (let x = x0; x <= x1; x++) if (this.inkAt(x, y, ms)) n++;
      return n >= 0.85 * w;
    };
    const colFull = (x: number) => {
      let n = 0;
      for (let y = y0; y <= y1; y++) if (this.inkAt(x, y, ms)) n++;
      return n >= 0.85 * h;
    };
    const run = (from: number, step: number, to: number, full: (v: number) => boolean) => {
      let t = 0;
      for (let v = from; v !== to && full(v); v += step) t++;
      return t;
    };
    const out: Array<'left' | 'right' | 'top' | 'bottom'> = [];
    const room = Math.ceil(1.5 * this.scale);
    const top = run(y0, 1, y1 + 1, rowFull);
    const bottom = run(y1, -1, y0 - 1, rowFull);
    const left = run(x0, 1, x1 + 1, colFull);
    const right = run(x1, -1, x0 - 1, colFull);
    if (top > 0 && top <= maxThick && h - top >= room) out.push('top');
    if (bottom > 0 && bottom <= maxThick && h - bottom >= room) out.push('bottom');
    if (left > 0 && left <= maxThick && w - left >= room) out.push('left');
    if (right > 0 && right <= maxThick && w - right >= room) out.push('right');
    return out;
  }

  /** Je v oblasti (bez masek) nějaký inkoust? */
  hasInk(region: Rect, masks: Rect[] = []): boolean {
    const r = this.rectPx(region);
    const ms = masks.map((m) => this.maskPx(m));
    for (let y = Math.max(0, r.y0); y < Math.min(this.gp.height, r.y1); y++)
      for (let x = Math.max(0, r.x0); x < Math.min(this.gp.width, r.x1); x++)
        if (this.inkAt(x, y, ms)) return true;
    return false;
  }

  /**
   * Pásma bílého místa (řádky bez inkoustu v daném sloupci), od horního k dolnímu, mezi `high` a
   * `low` (body, y nahoru). Vrací jen pásma nejméně `minHeight` bodů vysoká.
   */
  bands(
    x0: number,
    x1: number,
    high: number,
    low: number,
    masks: Rect[],
    minHeight: number,
  ): Band[] {
    const ms = masks.map((m) => this.maskPx(m));
    const px0 = Math.max(0, Math.round(x0 * this.scale));
    const px1 = Math.min(this.gp.width, Math.round(x1 * this.scale));
    const ytop = Math.max(0, Math.round(this.heightPx - high * this.scale));
    const ybot = Math.min(this.gp.height, Math.round(this.heightPx - low * this.scale));
    const out: Band[] = [];
    let start = -1;
    const flush = (end: number) => {
      if (start < 0) return;
      const h = (end - start) / this.scale;
      if (h >= minHeight)
        out.push({
          top: (this.heightPx - start) / this.scale,
          bottom: (this.heightPx - end) / this.scale,
        });
      start = -1;
    };
    for (let y = ytop; y < ybot; y++) {
      let any = false;
      for (let x = px0; x < px1 && !any; x++) any = this.inkAt(x, y, ms);
      if (any) flush(y);
      else if (start < 0) start = y;
    }
    flush(ybot);
    return out;
  }

  /** Dotýká se inkoust okraje oblasti zevnitř a pokračuje venku (znak nebo čára useknutá okrajem)? */
  touchesBorder(region: Rect, masks: Rect[] = []): boolean {
    const r = this.rectPx(region);
    const ms = masks.map((m) => this.maskPx(m));
    for (let x = r.x0; x < r.x1; x++) {
      if (this.inkAt(x, r.y0, ms) && this.inkAt(x, r.y0 - 1, ms)) return true;
      if (this.inkAt(x, r.y1 - 1, ms) && this.inkAt(x, r.y1, ms)) return true;
    }
    for (let y = r.y0; y < r.y1; y++) {
      if (this.inkAt(r.x0, y, ms) && this.inkAt(r.x0 - 1, y, ms)) return true;
      if (this.inkAt(r.x1 - 1, y, ms) && this.inkAt(r.x1, y, ms)) return true;
    }
    return false;
  }

  /**
   * Které strany oblasti mají okraj bez inkoustu (nejkrajnější `depth` pixelů). Strana, kde se
   * inkoust okraje dotýká, by znak nebo čáru oříznula nebo na ni těsně doléhala.
   */
  freeSides(
    region: Rect,
    masks: Rect[] = [],
    depth = 2,
  ): { left: boolean; right: boolean; top: boolean; bottom: boolean } {
    const r = this.rectPx(region);
    const ms = masks.map((m) => this.maskPx(m));
    const out = { left: true, right: true, top: true, bottom: true };
    for (let d = 0; d < depth; d++) {
      for (let x = r.x0; x < r.x1; x++) {
        if (this.inkAt(x, r.y0 + d, ms)) out.top = false;
        if (this.inkAt(x, r.y1 - 1 - d, ms)) out.bottom = false;
      }
      for (let y = r.y0; y < r.y1; y++) {
        if (this.inkAt(r.x0 + d, y, ms)) out.left = false;
        if (this.inkAt(r.x1 - 1 - d, y, ms)) out.right = false;
      }
    }
    return out;
  }

  /** Podíl sloupců (`columns`) nebo řádků (`rows`) oblasti, které obsahují inkoust. */
  coverage(region: Rect, axis: 'columns' | 'rows'): number {
    const r = this.rectPx(region);
    const w = r.x1 - r.x0;
    const h = r.y1 - r.y0;
    if (w <= 0 || h <= 0) return 0;
    let hit = 0;
    if (axis === 'columns') {
      for (let x = r.x0; x < r.x1; x++)
        for (let y = r.y0; y < r.y1; y++)
          if (this.ink(x, y)) {
            hit++;
            break;
          }
      return hit / w;
    }
    for (let y = r.y0; y < r.y1; y++)
      for (let x = r.x0; x < r.x1; x++)
        if (this.ink(x, y)) {
          hit++;
          break;
        }
    return hit / h;
  }

  /**
   * Prochází souvislý inkoust (čára, výplň buňky) z jednoho obdélníku do druhého? Slouží k poznání,
   * že dvě oblasti patří k jedné tabulce nebo grafice. Obdélníky se musí dotýkat nebo mít mezi sebou
   * jen úzkou mezeru; porovnává se pás mezi nimi (rozšířený o 1 pixel do obou stran).
   */
  linked(a: Rect, b: Rect): boolean {
    const ra = this.rectPx(a);
    const rb = this.rectPx(b);
    const xo0 = Math.max(ra.x0, rb.x0);
    const xo1 = Math.min(ra.x1, rb.x1);
    const yo0 = Math.max(ra.y0, rb.y0);
    const yo1 = Math.min(ra.y1, rb.y1);
    // vedle sebe (vodorovná mezera): souvislý inkoust zleva doprava v některém řádku
    if (yo1 > yo0) {
      const left = ra.x1 <= rb.x0 ? ra : rb;
      const right = left === ra ? rb : ra;
      const gx0 = left.x1 - 1;
      const gx1 = right.x0 + 1;
      if (gx1 > gx0 && gx1 - gx0 < 40)
        for (let y = yo0; y < yo1; y++) {
          let all = true;
          for (let x = gx0; x < gx1 && all; x++) if (!this.ink(x, y)) all = false;
          if (all) return true;
        }
    }
    // nad sebou (svislá mezera): souvislý inkoust shora dolů v některém sloupci
    if (xo1 > xo0) {
      const upper = ra.y1 <= rb.y0 ? ra : rb;
      const lower = upper === ra ? rb : ra;
      const gy0 = upper.y1 - 1;
      const gy1 = lower.y0 + 1;
      if (gy1 > gy0 && gy1 - gy0 < 40)
        for (let x = xo0; x < xo1; x++) {
          let all = true;
          for (let y = gy0; y < gy1 && all; y++) if (!this.ink(x, y)) all = false;
          if (all) return true;
        }
    }
    return false;
  }
}
