import { describe, expect, it } from 'vitest';
import type { Ship } from './api';
import { extendWakes, joinWakes, WAKE_MS, whitePath, wakeRuns } from './wake';

const NOW = 100_000_000;
const ship = (o: Partial<Ship> = {}) => ({ mmsi: 7, lat: 25, lon: -77, speed: 12, course: 0, heading: 0, pos_ms: NOW, ...o }) as Ship;

describe('extendWakes', () => {
  it('grows as a ship sails, and not while it is moored or its speed unknown', () => {
    const one = extendWakes({}, [ship()], NOW);
    expect(one[7]).toEqual([{ t: NOW, la: 25, lo: -77 }]);
    expect(extendWakes(one, [ship({ pos_ms: NOW + 1 })], NOW + 1)).toBe(one);
    expect(extendWakes(one, [ship({ lat: 25.01, pos_ms: NOW + 9 })], NOW + 9)[7]).toHaveLength(2);
    for (const speed of [0.2, null]) expect(extendWakes(one, [ship({ lat: 25.01, speed, pos_ms: NOW + 9 })], NOW + 9)).toBe(one);
  });
  it('drops a wake once it is gone', () => {
    const one = extendWakes({}, [ship()], NOW);
    expect(extendWakes(one, [], NOW + WAKE_MS)).toBe(one);
    expect(extendWakes(one, [], NOW + WAKE_MS + 1)).toEqual({});
    expect(extendWakes({}, [ship({ pos_ms: NOW - WAKE_MS - 1 })], NOW)).toEqual({});
  });
});

it('puts the log before what was heard since', () => {
  const p = (t: number) => ({ t, la: 0, lo: 0 });
  expect(joinWakes({ 1: [p(1), p(5)], 2: [p(2)] }, { 1: [p(4)], 3: [p(9)] })).toEqual({ 1: [p(1), p(4)], 2: [p(2)], 3: [p(9)] });
});

describe('wakeRuns', () => {
  const spot = (lon: number, lat: number) => ({ x: lon, y: lat });
  const at = (minsAgo: number, y: number) => ({ t: NOW - minsAgo * 60_000, la: y, lo: 0 });
  it('starts at the stern, not under the hull, and ends where it is gone', () => {
    const r = wakeRuns([at(40, 4), at(20, 3), at(10, 2), at(1, 0.1)], { x: 0, y: 0 }, { x: 0, y: 0.2 }, spot, NOW);
    expect(r.map((x) => x.map((m) => m.y))).toEqual([[0.2, 2, 3]]);
  });
  it('is broken where the ship was not heard', () => {
    const r = wakeRuns([at(20, 11), at(19, 10), at(2, 1)], { x: 0, y: 0 }, { x: 0, y: 0.2 }, spot, NOW);
    expect(r.map((x) => x.map((m) => m.y))).toEqual([[0.2, 1], [10, 11]]);
  });
});

describe('whitePath', () => {
  const w = { ship: { x: 0, y: 0 }, stern: { x: 0, y: 0.2 }, going: { dir: 0, speed: 20 }, size: { long: 100, wide: 20 } };
  it('goes back along the course of a ship just heard, as far as it sailed in minutes or half of the foam', () => {
    expect(whitePath(undefined, w, 1)).toEqual([{ x: 0, y: 0.2 }, { x: 0, y: 1.2 }]);
    expect(whitePath(undefined, w, 3)[1].y).toBeCloseTo(0.2 + 1.852, 3);
    expect(whitePath(undefined, w, 50)[1].y).toBeCloseTo(25.2, 3);
  });
  it('is what was heard once that is long enough, and has no guess for a ship that lies still', () => {
    const heard = [{ x: 0, y: 0.2, age: 0, color: '' }, { x: 3, y: 3, age: 0.1, color: '' }];
    expect(whitePath(heard, w, 2)).toHaveLength(2);
    expect(whitePath(undefined, { ...w, going: null }, 2)).toEqual([w.stern]);
  });
});
