import { describe, expect, it } from 'vitest';
import { coloursAt, HILL_LEVELS, hillsFor, holds, LEVELS, widerThan } from './ground';
import { viewBox, type Palette } from './terrain';

const held = (s: { lat: number; lon: number }, v: { x: number; y: number; halfKm: number }, halfW: number) => {
  const b = viewBox(s, v, halfW);
  return [LEVELS, HILL_LEVELS].every((levels) => holds(hillsFor(b, levels).frame, b));
};

describe('hillsFor', () => {
  it('holds the view wherever it is, up to the widest map', () => {
    for (const lat of [-33, 0, 20.3, 40, 60])
      for (let lon = -179; lon < 180; lon += 7.3) for (const halfKm of [2, 60, 180, 380, 780]) expect(held({ lat, lon }, { x: 0, y: 0, halfKm }, halfKm * 1.4)).toBe(true);
  });
  it('takes the closest level for a small view and wider ones as it grows', () => {
    const zoom = (halfKm: number) => hillsFor(viewBox({ lat: 40, lon: -105 }, { x: 0, y: 0, halfKm }, halfKm)).level.zoom;
    expect([20, 180, 390, 790].map(zoom)).toEqual(LEVELS.map((l) => l.zoom));
  });
  it('knows a closer picture does not fill a view zoomed out from it', () => {
    const b = (halfKm: number) => viewBox({ lat: 40, lon: -105 }, { x: 0, y: 0, halfKm }, halfKm * 1.23);
    const near = hillsFor(b(200)).frame;
    expect([holds(near, b(200)), holds(near, b(520)), holds(hillsFor(b(520)).frame, b(200))]).toEqual([true, false, true]);
  });
  it('makes the next two levels out ready, and none past the widest', () => {
    expect(HILL_LEVELS.map((l) => widerThan(l).map((w) => w.zoom))).toEqual([[11, 10], [10, 9], [9, 8], [8, 7], [7, 6], [6], []]);
  });
  it('goes closer for the hills, and leaves rain and the sea floor as they were', () => {
    const b = (halfKm: number) => viewBox({ lat: 18.4, lon: -66.1 }, { x: 0, y: 0, halfKm }, halfKm * 1.45);
    expect([8, 16, 45, 90].map((h) => hillsFor(b(h), HILL_LEVELS).level.zoom)).toEqual([12, 11, 10, 9]);
    expect(hillsFor(b(8)).level.zoom).toBe(9);
  });
  it('colours low land only close in', () => {
    const p: Palette = { shadow: '#000000', light: '#ffffff', heights: [[0, '#406040', 0]], low: [[0, '#406040', 0], [40, '#606040', 1]] };
    expect(HILL_LEVELS.map((l) => coloursAt(p, l).heights.length)).toEqual([2, 2, 1, 1, 1, 1, 1]);
  });
  it('gives a ship that moves a little the same picture', () => {
    const at = (lon: number) => hillsFor(viewBox({ lat: 20, lon }, { x: 0, y: 0, halfKm: 50 }, 70)).frame;
    expect(at(-68.31)).toEqual(at(-68.3));
  });
});
