import { describe, expect, it } from 'vitest';
import { BROUGHT_SHARE, clampView, ringKm, viewHolding, viewOf, zoomView } from './mapview';

const lim = { nearestKm: 1.5, widestKm: 400 };

describe('map view', () => {
  it('clamps to the limits and keeps the edge inside the widest view', () => {
    expect(clampView({ x: 900, y: -900, halfKm: 1000 }, lim)).toEqual({ x: 0, y: 0, halfKm: 400 });
    expect(clampView({ x: 0, y: 0, halfKm: 0.1 }, lim).halfKm).toBe(1.5);
    expect(clampView({ x: 900, y: -900, halfKm: 100 }, lim)).toEqual({ x: 300, y: -300, halfKm: 100 });
  });
  it('zooms around a point so it stays put on screen', () => {
    const v = viewOf(100);
    const at = { x: 40, y: -20 };
    const z = zoomView(v, 0.5, lim, at);
    expect(z.halfKm).toBe(50);
    // the point's offset from the centre, in half-heights, is unchanged
    expect((at.x - z.x) / z.halfKm).toBeCloseTo((at.x - v.x) / v.halfKm);
    expect((at.y - z.y) / z.halfKm).toBeCloseTo((at.y - v.y) / v.halfKm);
  });
  it('moves to a spot out of view, and widens only when it must', () => {
    const v = { x: 10, y: 10, halfKm: 20 };
    const shows = (w: typeof v, p: { x: number; y: number }, aspect: number) =>
      Math.abs(p.x - w.x) <= w.halfKm * aspect * BROUGHT_SHARE + 1e-9 && Math.abs(p.y - w.y) <= w.halfKm * BROUGHT_SHARE + 1e-9;
    expect(viewHolding(v, { x: 40, y: 0 }, 2, lim)).toBe(v);
    const near = viewHolding(v, { x: 10, y: 35 }, 2, lim);
    expect(near.halfKm).toBe(20);
    expect(shows(near, { x: 10, y: 35 }, 2)).toBe(true);
    for (const [aspect, at] of [[2, { x: -200, y: 50 }], [0.5, { x: 120, y: -30 }]] as const) {
      const far = viewHolding(v, at, aspect, lim);
      expect(far.halfKm).toBeGreaterThan(20);
      expect(shows(far, at, aspect)).toBe(true);
      expect(shows(far, v, aspect)).toBe(true);
    }
  });
  it('picks the widest ring that fits', () => {
    expect([50, 100, 400, 1.5, 36].map((h) => ringKm(h))).toEqual([50, 100, 400, 1, 25]);
    expect(ringKm(75, 0.9)).toBe(50);
  });
});
