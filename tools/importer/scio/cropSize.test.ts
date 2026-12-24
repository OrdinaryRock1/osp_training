// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { bodyFontSize, cropScale, STEM_WIDTH_PX, TEXT_PX, TIMES_FACTOR } from './cropSize';
import { isCenteredContinuation } from './crops';
import { checkCropSize } from './verify/cropSizeCheck';

describe('velikost výřezů', () => {
  it('velikost písma určí převažující text, ne indexy', () => {
    expect(
      bodyFontSize([
        { size: 10.02, str: 'dlouhý běžný text' },
        { size: 6.5, str: '23' },
      ]),
    ).toBe(10);
  });

  it('text ve výřezu je stejně velký jako okolní', () => {
    const { pxPerPt, capped } = cropScale(10, [100, 250], STEM_WIDTH_PX);
    expect(capped).toBe(false);
    expect(pxPerPt).toBeCloseTo((TEXT_PX * TIMES_FACTOR) / 10);
  });

  it('nejširší výřez se vejde a celá sada má jedno měřítko', () => {
    const { pxPerPt, capped } = cropScale(10, [100, 400], STEM_WIDTH_PX);
    expect(capped).toBe(true);
    expect(400 * pxPerPt).toBeCloseTo(STEM_WIDTH_PX);
  });

  it('kontrola hlásí původní malé měřítko', () => {
    expect(checkCropSize('q-01:s0', 129, 100)).toHaveLength(1);
    expect(checkCropSize('q-01:s0', 194, 100)).toEqual([]);
    expect(checkCropSize('q-01:s0', STEM_WIDTH_PX, 500)).toEqual([]);
  });
});

describe('isCenteredContinuation', () => {
  const line = (text: string, x0 = 0, x1 = 100) => ({ text, x0, x1 });
  it('spojí pokračování vycentrované věty', () => {
    expect(isCenteredContinuation(line('Z pytlíku s kuličkami'), line('postupně vybereme'))).toBe(
      true,
    );
  });
  it('nespojí podmínky, samostatné věty ani nevycentrované řádky', () => {
    for (const [upper, lower] of [
      ['Vlak začal brzdit, díky čemuž za', '20 s rovnoměrného zpomalování zastavil.'],
      ['2 tablety denně každý všední den', '(pondělí–pátek). O víkendu léky neužívá.'],
      ['poseká stálou rovnoměrnou rychlostí', '25 % z 80hektarového pole za každých'],
    ] as const)
      expect(isCenteredContinuation(line(upper), line(lower))).toBe(true);
    expect(isCenteredContinuation(line('platí pro'), line('3 > x'))).toBe(false);
    expect(isCenteredContinuation(line('platí pro'), line('(1) první tvrzení neplatí'))).toBe(
      false,
    );
    expect(isCenteredContinuation(line('a > 0'), line('b < 0'))).toBe(false);
    expect(isCenteredContinuation(line('xy > 0'), line('xy < 1'))).toBe(false);
    expect(isCenteredContinuation(line('První věta.'), line('postupně dál'))).toBe(false);
    expect(isCenteredContinuation(line('nadpis', 0, 50), line('pokračuje dál'))).toBe(false);
  });
});
