import { describe, expect, it } from 'vitest';
import { corners, lightAt, planeShadowPx, shipShadow } from './shadow';
import { DECK } from './shipart';
import type { Family } from './ships';

const MIAMI = [25.8, -80.2] as const;
const at = (iso: string) => lightAt(...MIAMI, Date.parse(iso));
const morning = at('2026-12-25T14:00:00Z')!;
const noon = at('2026-12-25T17:25:00Z')!;
const box = (d: string) => {
  const p = corners(d);
  const [x, y] = [p.map((v) => v[0]), p.map((v) => v[1])];
  return { w: Math.min(...x), e: Math.max(...x), n: Math.min(...y), s: Math.max(...y) };
};

describe('lightAt', () => {
  it('points shadows away from the sun', () => {
    expect(morning.x).toBeLessThan(0);
    expect(morning.y).toBeLessThan(0);
    expect(noon.y).toBeLessThan(-0.99);
    expect(at('2026-12-25T21:00:00Z')!.x).toBeGreaterThan(0);
  });
  it('stretches them as the sun drops', () => {
    expect(morning.stretch).toBeGreaterThan(noon.stretch);
  });
  it('takes the moon at night: two days past full it rises in the east and casts them west', () => {
    const night = at('2026-12-26T04:00:00Z')!;
    expect(night.x).toBeLessThan(-0.5);
    expect(night.strength).toBeGreaterThan(0.5);
    expect(night.strength).toBeLessThan(noon.strength);
  });
  it('has none with both down, or with a new moon', () => {
    expect(at('2026-12-25T23:30:00Z')).toBeNull();
    // new moon on 8 January 2027
    for (let h = 0; h < 24; h++) {
      const l = at(new Date(Date.parse('2027-01-08T00:00:00Z') + h * 3_600_000).toISOString());
      if (h < 11) expect(l).toBeNull();
    }
  });
  it('points them south below the equator', () => {
    expect(lightAt(-33.9, 151.2, Date.parse('2026-06-21T02:00:00Z'))!.y).toBeGreaterThan(0.95);
  });
});

describe('planeShadowPx', () => {
  it('grows with height up to a limit, and needs a height', () => {
    const px = [0, 300, 5000, 35000, 40000].map((ft) => planeShadowPx(ft, noon)!);
    expect([...px].sort((a, b) => a - b)).toEqual(px);
    expect(planeShadowPx(60000, noon)).toBe(px[4]);
    expect(planeShadowPx(40000, { ...noon, stretch: 1000 })).toBeLessThan(51);
    expect(planeShadowPx(null, noon)).toBeNull();
  });
  it('counts from the land, and from the sea until its height is known', () => {
    expect(planeShadowPx(7300, noon, 5300)).toBe(planeShadowPx(2000, noon));
    expect(planeShadowPx(5200, noon, 5300)).toBe(planeShadowPx(0, noon));
    expect(planeShadowPx(7300, noon, null)).toBe(planeShadowPx(7300, noon, 0));
  });
});

describe('shipShadow', () => {
  const size = { long: 100, wide: 28 };
  it('draws every kind with finite numbers', () => {
    for (const f of Object.keys(DECK) as Family[]) {
      const d = shipShadow(f, size, 30, morning);
      expect(d).not.toMatch(/NaN|Infinity|e/);
      expect(box(d).s - box(d).n).toBeGreaterThan(50);
    }
  });
  it('falls on the side away from the sun, whichever way the ship faces', () => {
    const north = { ...noon, bearing: 0 };
    const ahead = box(shipShadow('passenger', size, 0, north));
    expect(ahead.n).toBeLessThan(-51);
    expect(ahead.s).toBeLessThan(51);
    // heading east, north is to port
    const beam = box(shipShadow('passenger', size, 90, north));
    expect(beam.w).toBeLessThan(-20);
    expect(beam.e).toBeLessThan(15);
  });
  it('stops growing with the sun at the horizon', () => {
    const b = box(shipShadow('sail', size, 0, { ...noon, bearing: 0, stretch: 1000 }));
    expect(b.n).toBeGreaterThan(-300);
  });
});
