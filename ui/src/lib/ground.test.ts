import { describe, expect, it } from 'vitest';
import { hillsFor, LEVELS } from './ground';
import { toKm, viewBox } from './terrain';

const holds = (s: { lat: number; lon: number }, v: { x: number; y: number; halfKm: number }, halfW: number) => {
  const b = viewBox(s, v, halfW);
  const { frame } = hillsFor(b);
  const [x0, y0] = toKm(frame.site, b.west, b.north);
  const [x1, y1] = toKm(frame.site, b.east, b.south);
  return x0 >= -frame.halfWKm && x1 <= frame.halfWKm && y0 >= -frame.halfHKm && y1 <= frame.halfHKm;
};

describe('hillsFor', () => {
  it('holds the view wherever it is, up to the widest map', () => {
    for (const lat of [-33, 0, 20.3, 40, 60])
      for (let lon = -179; lon < 180; lon += 7.3) for (const halfKm of [2, 60, 180, 380, 780]) expect(holds({ lat, lon }, { x: 0, y: 0, halfKm }, halfKm * 1.4)).toBe(true);
  });
  it('takes the closest level for a small view and wider ones as it grows', () => {
    const zoom = (halfKm: number) => hillsFor(viewBox({ lat: 40, lon: -105 }, { x: 0, y: 0, halfKm }, halfKm)).level.zoom;
    expect([20, 180, 390, 790].map(zoom)).toEqual(LEVELS.map((l) => l.zoom));
  });
  it('gives a ship that moves a little the same picture', () => {
    const at = (lon: number) => hillsFor(viewBox({ lat: 20, lon }, { x: 0, y: 0, halfKm: 50 }, 70)).frame;
    expect(at(-68.31)).toEqual(at(-68.3));
  });
});
