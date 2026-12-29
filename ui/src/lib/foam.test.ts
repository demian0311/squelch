import { describe, expect, it } from 'vitest';
import { bowFoam, outlines, paleWater, whiteWater } from './foam';
import type { Run } from './plume';

const pairs = (d: string) => [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);

describe('outlines', () => {
  const area = (l: [number, number][]) => l.reduce((a, [x, y], i) => a + x * l[(i + 1) % l.length][1] - l[(i + 1) % l.length][0] * y, 0) / 2;
  it('goes round a disc, and the other way round a hole in it', () => {
    const ring = (x: number, y: number) => (Math.hypot(x, y) < 1 && Math.hypot(x, y) > 0.5 ? 1 : 0);
    const loops = outlines(ring, 0.5, -1.5, -1.5, 0.02, 0.02, 150, 150).map(area);
    expect(loops).toHaveLength(2);
    expect(loops[0] * loops[1]).toBeLessThan(0);
    expect(Math.abs(loops[0] + loops[1])).toBeCloseTo(Math.PI * 0.75, 1);
  });
});

describe('whiteWater', () => {
  const back = [{ x: 5, y: 5 }, { x: 5, y: 9 }, { x: 5, y: 35 }];
  it('lies behind the stern, within the hull and a little more, and thins out', () => {
    const all = whiteWater(back, 10, 1, 200);
    const p = all.flatMap(pairs);
    expect(p.every(([x, y]) => y > -0.02 && y < 1.02 && Math.abs(x) < 0.13)).toBe(true);
    expect(p.filter(([, y]) => y < 0.3).length).toBeGreaterThan(p.filter(([, y]) => y > 0.7).length);
  });
  it('bends with the path', () => {
    const turn = Array.from({ length: 30 }, (_, i) => ({ x: 10 - 10 * Math.cos(i / 20), y: 10 * Math.sin(i / 20) }));
    const far = whiteWater(turn, 10, 0.5, 200).flatMap(pairs).filter(([x, y]) => Math.hypot(x, y) > 0.5);
    for (const [x, y] of far) expect(Math.abs(Math.hypot(x * 10 - 10, y * 10) - 10)).toBeLessThan(0.8);
  });
  it('has fewer points on a small ship, but some', () => {
    const size = (px: number) => whiteWater(back, 10, 1, px).join('').length;
    expect(size(30)).toBeGreaterThan(200);
    expect(size(30) * 5).toBeLessThan(size(200));
  });
  it('is none without a path, and has no broken numbers', () => {
    expect(whiteWater([back[0]], 10, 1, 200)).toEqual([]);
    expect(whiteWater([back[0], back[0]], 10, 1, 200)).toEqual([]);
    expect([...whiteWater(back, 10, 1, 200), ...bowFoam()].join()).not.toMatch(/NaN|Inf/);
  });
});

describe('paleWater', () => {
  const run: Run = Array.from({ length: 40 }, (_, i) => ({ x: i, y: 0, age: i / 400, color: '' }));
  it('is bands that all start at the stern, so none meet end to end', () => {
    const b = paleWater(run, 0.1, 20).map((s) => pairs(s.d).map(([x]) => x));
    for (const xs of b) expect(Math.min(...xs)).toBeCloseTo(0, 3);
    const ends = b.map((xs) => Math.max(...xs));
    expect(ends).toEqual([...ends].sort((p, q) => p - q));
    expect(ends[ends.length - 1]).toBeCloseTo(39, 1);
  });
  it('starts fainter where the ship was not heard for a while', () => {
    const late = paleWater(run.map((m) => ({ ...m, age: 0.5 + m.age })), 0.1, 20);
    expect(late.length).toBeGreaterThan(0);
    expect(late.length).toBeLessThan(paleWater(run, 0.1, 20).length);
  });
  it('is none for one place, heard once or twice', () => {
    expect(paleWater(run.slice(0, 1), 0.1, 20)).toEqual([]);
    expect(paleWater([run[0], run[0]], 0.1, 20)).toEqual([]);
  });
});
