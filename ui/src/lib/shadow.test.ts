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
  it('stretches them as the sun drops, and ends them at sunset', () => {
    expect(morning.stretch).toBeGreaterThan(noon.stretch);
    expect(at('2026-12-26T01:00:00Z')).toBeNull();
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
