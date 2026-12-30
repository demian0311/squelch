import { describe, expect, it } from 'vitest';
import { BROUGHT_SHARE, clampView, lineInView, viewHolding, viewOf, zoomView } from './mapview';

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
  it('counts a spot under a card at the right as out of view', () => {
    const v = { x: 0, y: 0, halfKm: 20 };
    const at = { x: 5, y: 0 };
    expect(viewHolding(v, at, 1, lim)).toBe(v);
    const w = viewHolding(v, at, 1, lim, 0.4);
    // left of the covered 40 %, which starts at 0.2 half-widths right of the middle
    expect((at.x - w.x) / w.halfKm).toBeLessThan(0.2);
    expect(w.halfKm).toBe(20);
    // also where the view is held at the edge of what the map may show
    const far = viewHolding({ x: 0, y: 0, halfKm: 100 }, { x: 200, y: 0 }, 1, lim, 0.4);
    expect((200 - far.x) / far.halfKm).toBeLessThan(0.2);
  });
  it('cuts a line to what the view shows', () => {
    const v = { x: 0, y: 0, halfKm: 10 };
    expect(lineInView({ x: -5, y: 0 }, { x: 5, y: 5 }, v, 2)).toEqual([{ x: -5, y: 0 }, { x: 5, y: 5 }]);
    // twice as wide as tall: 20 to the side, 10 down
    expect(lineInView({ x: 0, y: 0 }, { x: 40, y: 0 }, v, 2)).toEqual([{ x: 0, y: 0 }, { x: 20, y: 0 }]);
    expect(lineInView({ x: 0, y: -40 }, { x: 0, y: 40 }, v, 2)).toEqual([{ x: 0, y: -10 }, { x: 0, y: 10 }]);
    expect(lineInView({ x: 30, y: 0 }, { x: 30, y: 5 }, v, 2)).toBeNull();
    expect(lineInView({ x: 15, y: -30 }, { x: 60, y: 0 }, v, 2)).toBeNull();
  });
});
