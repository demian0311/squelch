import { describe, expect, it } from 'vitest';
import { hullEnd, lightAt, outline, planeShadowPx, shipShadow } from './shadow';
import { DECK } from './shipart';
import type { Family } from './ships';

const MIAMI = [25.8, -80.2] as const;
const at = (iso: string) => lightAt(...MIAMI, Date.parse(iso));
const morning = at('2026-12-25T14:00:00Z')!;
const noon = at('2026-12-25T17:25:00Z')!;
const box = (d: string) => {
  const p = outline(d);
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

/** How far outside a closed line a point is, 0 inside. */
function outside([x, y]: number[], line: number[][]) {
  let inside = false;
  let near = Infinity;
  line.forEach(([bx, by], i) => {
    const [ax, ay] = line.at(i - 1)!;
    if (ay > y !== by > y && x < ax + ((y - ay) * (bx - ax)) / (by - ay)) inside = !inside;
    const long = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = long ? Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / long)) : 0;
    near = Math.min(near, Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)));
  });
  return inside ? 0 : near;
}

describe('outline', () => {
  it('follows a curve, not its handles', () => {
    expect(box('M0 0C0 10 10 10 10 0')).toEqual({ w: 0, e: 10, n: 0, s: 7.5 });
    expect(box('M0 0Q5 10 10 0').s).toBe(5);
  });
  it('reads relative commands, as the rounded blocks on deck are drawn', () => {
    expect(outline('M2 1h4q2 0 2 2v3h-6z')).toEqual(outline('M2 1H6Q8 1 8 3V6H2Z'));
    expect(box(DECK.tug[2].d)).toEqual({ w: -8, e: 8, n: -26, s: 2 });
    expect(box(DECK.passenger[6].d)).toEqual({ w: -5, e: 5, n: 21, s: 31 });
    expect(box(DECK.fishing[2].d)).toEqual({ w: -8, e: 8, n: -28, s: -8 });
  });
});

describe('shipShadow', () => {
  it('shows nothing past the hull on the side of the sun', () => {
    // farther than the tallest mast's shadow here
    const LONGEST = 125;
    const NEAR = 0.05;
    for (const [f, layers] of Object.entries(DECK)) {
      const hull = outline(layers[0].d);
      const d = shipShadow(f as Family, { long: 100, wide: 28 }, 0, { ...noon, bearing: 0 });
      // every point of it is the hull moved some of the way from the sun, none is off the hull the other way
      // a move of n changes the distance to the hull by n at most, so a point far from it can jump
      const off = ([x, y]: number[]) => {
        let least = Infinity;
        for (let k = 0; k < LONGEST && least >= NEAR; ) {
          const far = outside([x, y + k], hull);
          least = Math.min(least, far);
          k += Math.max(far - NEAR, 1 / 16);
        }
        return least;
      };
      for (const part of d.split('Z').filter(Boolean)) {
        const pts = outline(part);
        pts.forEach((p, i) => {
          const q = pts.at(i - 1)!;
          expect(off(p), f).toBeLessThan(NEAR);
          expect(off([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]), f).toBeLessThan(NEAR);
        });
      }
    }
  });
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
  it('answers to the sun as a plane does', () => {
    const out = (stretch: number) => -50 - box(shipShadow('passenger', size, 0, { ...noon, bearing: 0, stretch })).n;
    const plane = (stretch: number) => planeShadowPx(20000, { ...noon, stretch })!;
    for (const stretch of [0.1, 2, 1000]) expect(out(stretch) / out(1)).toBeCloseTo(plane(stretch) / plane(1), 2);
  });
  it('shows past the edge of the smallest ship', () => {
    const b = box(shipShadow('unknown', { long: 23, wide: 7 }, 0, { ...noon, bearing: 0 }));
    expect(-11.5 - b.n).toBeGreaterThan(3);
  });
});

describe('hullEnd', () => {
  const size = { long: 200, wide: 56 };
  it('is the bow ahead, the stern behind and the side abeam', () => {
    expect(hullEnd('passenger', size, 0)).toBeCloseTo(100, 3);
    expect(hullEnd('passenger', size, 180)).toBeCloseTo(100, 3);
    expect(hullEnd('passenger', size, 90)).toBeCloseTo(27, 3);
    expect(hullEnd('passenger', size, -90)).toBeCloseTo(27, 3);
  });
  it('is short of the bow for a ship that crabs', () => {
    const end = hullEnd('passenger', size, 10);
    expect(end).toBeLessThan(100);
    expect(end).toBeGreaterThan(80);
  });
  it('passes both bows of a ferry', () => {
    expect(hullEnd('fast', size, 0)).toBeCloseTo(60, 3);
    expect(hullEnd('fast', size, 10)).toBeGreaterThan(80);
  });
  it('is somewhere on every hull, whichever way', () => {
    for (const f of Object.keys(DECK) as Family[]) for (let off = 0; off < 360; off += 7) expect(hullEnd(f, size, off), `${f} ${off}`).toBeGreaterThan(20);
  });
});
