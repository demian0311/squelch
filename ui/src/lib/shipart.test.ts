import { describe, expect, it } from 'vitest';
import { artOf, CRUISE_FROM_M, DECK, DECK_RATIO, hullSize, SIDE } from './shipart';
import { FAMILIES, LEAST_PX } from './ships';

const odyssey = { ship_type: 69, length_m: 348, beam_m: 42 };

describe('the drawings', () => {
  it('has both views of every family, the hull first', () => {
    for (const f of FAMILIES) for (const view of [DECK[f], SIDE[f]]) {
      expect(view[0].fill, f).toBe('hull');
      for (const l of view) expect(l.d, f).toMatch(/^M[^N]*$/);
    }
  });
  it('gives every kind but the unknown one its own look', () => {
    const known = FAMILIES.filter((f) => f !== 'unknown');
    expect(new Set(known.map((f) => JSON.stringify(DECK[f]))).size).toBe(known.length);
    expect(new Set(known.map((f) => JSON.stringify(SIDE[f]))).size).toBe(known.length);
  });
  it('draws a short passenger ship as a ferry', () => {
    expect(artOf('passenger', CRUISE_FROM_M - 1)).toBe('fast');
    expect(artOf('passenger', 348)).toBe('passenger');
    expect(artOf('passenger', null)).toBe('passenger');
    expect(artOf('tug', 30)).toBe('tug');
  });
});

describe('hullSize', () => {
  it('is no dart at harbour zoom: 7 m a pixel', () => {
    const k = hullSize(odyssey, 0.007);
    expect(k.long).toBeCloseTo(348 / 7, 5);
    expect(k.long / k.wide).toBeCloseTo(DECK_RATIO.passenger, 5);
  });
  it('is true in both directions close in', () => {
    const k = hullSize(odyssey, 0.001);
    expect(k.long).toBeCloseTo(348, 5);
    expect(k.wide).toBeCloseTo(42, 5);
    expect(k.true).toBe(true);
  });
  it('grows without a jump as the map zooms in', () => {
    let was = hullSize(odyssey, 0.05);
    for (let km = 0.05; km > 0.0005; km *= 0.99) {
      const k = hullSize(odyssey, km);
      expect(k.wide).toBeGreaterThanOrEqual(was.wide - 1e-9);
      expect(k.wide - was.wide).toBeLessThan(k.wide * 0.02);
      was = k;
    }
  });
  it('has a least size far out and with no length', () => {
    expect(hullSize(odyssey, 0.5)).toMatchObject({ long: LEAST_PX[2], true: false });
    expect(hullSize({ ship_type: null, length_m: null, beam_m: null }, 0.0001)).toMatchObject({ long: LEAST_PX[0], true: false });
  });
});
