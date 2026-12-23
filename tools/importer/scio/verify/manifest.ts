import { z } from 'zod';

/**
 * Soupis toho, co most (`bridge.ts`) vykreslil. Kontrola (`verify`) z něj ví, který HTML soubor
 * a který PNG patří ke které otázce, které kontexty se zobrazily a které výřezy stránky se použily
 * (včetně přesných hranic, zabílených čar rámečku a hashe každého výřezu).
 * Neobsahuje nic o správných odpovědích.
 */
const box = z.strictObject({ x0: z.number(), x1: z.number(), y0: z.number(), y1: z.number() });

export const cropRefSchema = z.strictObject({
  /** Např. `q-57:s0` (zadání), `q-57:g1-A` (možnost), `ctx-13` (kontext). */
  id: z.string(),
  role: z.enum(['stem', 'option', 'context']),
  page: z.number().int().positive(),
  /** Oblast, v níž leží zamýšlený obsah (body PDF, y nahoru). */
  roi: box,
  /** Skutečně vyříznutá oblast (obsah + okraj). */
  region: box,
  /** Ohraničení obsahu bez okraje a bez zamaskovaných čar. */
  ink: box,
  /** Hrany rámečku odpovědi zabílené ve výřezu. */
  masks: z.array(box),
  pad: z.number(),
  /** Pixely na bod PDF. */
  scale: z.number(),
  widthPx: z.number().int(),
  heightPx: z.number().int(),
  alt: z.string(),
  label: z.string().nullable(),
  group: z.string().nullable(),
  table: z.boolean(),
  pngSha256: z.string(),
  /**
   * Výraz vykreslený znovu z dat PDF (místo výřezu stránky): znaky, polohy a čáry, z nichž se obrázek
   * kreslí, plátno (body PDF) a počátek výřezu v pixelech plátna. Jinak `null`.
   */
  redraw: z
    .strictObject({
      runs: z.array(
        z.strictObject({
          str: z.string(),
          x: z.number(),
          y: z.number(),
          w: z.number(),
          size: z.number(),
          italic: z.boolean(),
        }),
      ),
      rules: z.array(
        z.strictObject({
          orientation: z.enum(['h', 'v']),
          at: z.number(),
          from: z.number(),
          to: z.number(),
          t: z.number(),
        }),
      ),
      canvas: box,
      cropPx: z.strictObject({ x0: z.number().int(), y0: z.number().int() }),
    })
    .nullable()
    .default(null),
});
export type CropRef = z.output<typeof cropRefSchema>;

export const manifestSchema = z.strictObject({
  schemaVersion: z.literal(2),
  testId: z.string(),
  pdfFile: z.string(),
  pdfSha256: z.string(),
  contexts: z.array(
    z.strictObject({
      id: z.string(),
      kind: z.string(),
      page: z.number(),
      role: z.string().nullable(),
      scope: z.string().nullable(),
      /** `auto` = text z rozboru, `crop` = výřez, `headings` = nadpisy sloupců, `none` = nezobrazuje se. */
      source: z.enum(['auto', 'crop', 'headings', 'none']),
      reasons: z.array(z.string()),
      area: box,
      crop: cropRefSchema.nullable(),
      /** Kontext je součástí výřezu jiného kontextu (jedna tabulka rozdělená mezi sloupce nebo řádky). */
      mergedInto: z.string().nullable().default(null),
      /** Kontext bez možného zobrazení (výřez se nepodařil). */
      blocked: z.array(z.string()),
    }),
  ),
  questions: z.array(
    z.strictObject({
      id: z.string(),
      number: z.number(),
      page: z.number(),
      /** `missing` = otázku se nepodařilo bezpečně převést; obrázek nevznikl. */
      status: z.enum(['rendered', 'missing']),
      reasons: z.array(z.string()),
      /** Důvody, proč obrázek nevznikl (jen u `missing`). */
      blocked: z.array(z.string()),
      /** Otázka obsahuje výřez (vzorec, tabulka, graf, obrázek). */
      usesCrops: z.boolean(),
      area: box,
      /** Kontexty v pořadí, v jakém jsou v obrázku (oddíl → skupina → společný text). */
      contextIds: z.array(z.string()),
      /** Výřezy zadání a možností (výřezy kontextů jsou u kontextu). */
      crops: z.array(cropRefSchema),
      htmlFile: z.string().nullable(),
      pngFile: z.string().nullable(),
    }),
  ),
});
export type Manifest = z.output<typeof manifestSchema>;
