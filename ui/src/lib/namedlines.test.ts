import { describe, expect, it } from 'vitest';
import { namedLines } from './namedlines';
import { clip, type Crossed, type Taken } from './places';
import { turned } from './ships';
import { toKm } from './terrain';

const PX = 800;
function at(lat: number, lon: number, halfKm: number, { up = 0, taken = [] as Taken[], x = 0, coast = undefined as Crossed | undefined } = {}) {
  const spot = (o: number, a: number) => {
    const [px, y] = toKm({ lat, lon }, o, a);
    return turned({ x: px, y }, up);
  };
  return namedLines(lon, spot, taken, [x - halfKm * 1.5, -halfKm, x + halfKm * 1.5, halfKm], (2 * halfKm) / PX, coast);
}
const names = (...a: Parameters<typeof at>) => at(...a).map((l) => l.name);

describe('namedLines', () => {
  it('shows the lines that cross the view, and no other', () => {
    expect(names(24, -76, 300)).toEqual(['Tropic of Cancer']);
    expect(names(40, -105, 800)).toEqual([]);
    expect(names(0, 0, 100)).toEqual(['Equator', 'Prime meridian']);
    expect(names(-23, -43, 200)).toEqual(['Tropic of Capricorn']);
    expect(names(66, -20, 200)).toEqual(['Arctic Circle']);
  });
  it('finds the date line from both sides, and its bend round Kiribati', () => {
    expect(names(-30, -174, 300)).toEqual(['Date line']);
    expect(names(20, 179, 300)).toEqual(['Date line']);
    expect(names(20, -179, 300)).toEqual(['Date line']);
    expect(names(-10, -151, 200)).toEqual(['Date line']);
    expect(names(-20, -180, 300)).toEqual([]);
  });
  it('stays inside the view, however close in', () => {
    for (const up of [0, 45, 90, 200])
      for (const halfKm of [0.2, 20, 800]) {
        const [l] = at(23.436, -76, halfKm, { up });
        const n = l.d.match(/-?[\d.]+(e-?\d+)?/g)!.map(Number);
        for (const v of n) expect(Math.abs(v)).toBeLessThanOrEqual(halfKm * 1.5 + 1e-6);
      }
  });
  it('writes a name along a turned line, never upside down', () => {
    for (const up of [0, 30, 90, 150, 180, 270, 359]) {
      const l = at(23.436, -76, 300, { up })[0].label!;
      expect(Math.abs(l.deg)).toBeLessThanOrEqual(90);
    }
    expect(Math.abs(at(23.436, -76, 300, { up: 90 })[0].label!.deg)).toBeCloseTo(90);
  });
  it('moves a name out of the way of a ship, or leaves it out', () => {
    const free = at(24, -76, 300)[0].label!;
    const moved = at(24, -76, 300, { taken: [free.box] })[0].label!;
    expect(moved.x).toBeLessThan(free.x);
    const full = at(24, -76, 300, { taken: [[-450, -300, 450, 300]] })[0];
    expect(full.label).toBeNull();
    expect(full.d).not.toBe('');
  });
  it('keeps the dashes in place while the map is dragged', () => {
    const k = 600 / PX;
    const phase = (x: number) => {
      const [l] = at(24, -76, 300, { x });
      const start = Number(l.d.match(/^M(-?[\d.]+)/)![1]);
      return (((start / k - l.dash) % 8) + 8) % 8;
    };
    const apart = Math.abs(phase(0) - phase(37)) % 8;
    expect(Math.min(apart, 8 - apart)).toBeLessThan(1e-3);
  });
  it('keeps a name off the coast, and off another line', () => {
    const free = at(24, -76, 300)[0].label!;
    const [x, y] = [(free.box[0] + free.box[2]) / 2, (free.box[1] + free.box[3]) / 2];
    const shore: Crossed = (b) => b[0] < x && b[2] > x && b[1] < y && b[3] > y;
    const moved = at(24, -76, 300, { coast: shore })[0].label!;
    expect(moved.x).not.toBeCloseTo(free.x);
    expect(at(24, -76, 300, { coast: () => true })[0].label).toBeNull();
    for (const l of at(0, 0, 100)) for (const o of at(0, 0, 100)) if (o.name !== l.name) for (const e of o.edges) expect(clip(e, l.label!.box)).toBeNull();
  });
});
