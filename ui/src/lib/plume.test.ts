import { describe, expect, it } from 'vitest';
import { plumeScale, smoke, type Plume, type Run } from './plume';

const run = (n: number, color = (_: number) => 'red', oldest = 1): Run => Array.from({ length: n }, (_, i) => ({ x: i, y: 0, age: (i / n) * oldest, color: color(i) }));
/** Every puff: where its middle is and how large. */
const puffs = (p: Plume) => p.shapes.flatMap((s) => [...s.d.matchAll(/M(-?[\d.]+) (-?[\d.]+)a([\d.]+)/g)].map(([, x, y, r]) => ({ x: +x + +r, y: +y, r: +r, opacity: s.opacity })));

describe('smoke', () => {
  const one = smoke([run(40)], 0.1, 1, true, 10);
  it('is lines at the plane and puffs farther back, up to the oldest place', () => {
    const xs = puffs(one).map((p) => p.x);
    expect(Math.min(...xs)).toBeGreaterThan(5);
    expect(Math.max(...xs)).toBeGreaterThan(35);
    expect(Math.max(...xs)).toBeLessThanOrEqual(39);
    // the lines begin behind the plane, not under it
    expect(Math.min(...one.shapes.flatMap((s) => [...s.d.matchAll(/[ML](-?[\d.]+) /g)].map((m) => +m[1])))).toBeCloseTo(1);
  });
  it('fades to nothing at its end, however short a time the plane was heard', () => {
    const brief = smoke([run(40, undefined, 0.3)], 0.1, 1, true, 10);
    expect(brief.shapes.map((s) => s.d)).toEqual(one.shapes.map((s) => s.d));
    expect(brief.fade).toEqual({ x: 0, y: 0, r: 39 });
    const end = puffs(brief).filter((p) => p.x > 37);
    expect(end.length).toBeGreaterThan(0);
    for (const p of end) expect(p.opacity).toBeLessThan(0.2);
  });
  it('is fainter as a whole once the plane is not heard', () => {
    const old = run(40).map((m) => ({ ...m, age: 0.5 + m.age / 2 }));
    expect(Math.max(...smoke([old], 0.1, 1, true, 10).shapes.map((s) => s.opacity))).toBeCloseTo(Math.max(...one.shapes.map((s) => s.opacity)) / 2);
  });
  it('is lines from end to end for a past flight, with no fade', () => {
    const past = smoke([run(40).map((m) => ({ ...m, age: 0 }))], 0.1, 1, true, 10);
    expect(past.fade).toBeNull();
    expect(puffs(past)).toEqual([]);
  });
  it('lies on the path, however it bends', () => {
    const bent: Run = [[0, 0], [10, 0], [10, 1], [30, 20]].map(([x, y], i) => ({ x, y, age: i / 5, color: 'red' }));
    for (const { x, y } of puffs(smoke([bent], 0.1, 1, false, 10))) expect(x > -2 && x < 33 && y > -3 && y < 23).toBe(true);
  });
  it('changes colour where the path does, however far out the map is', () => {
    expect(new Set(smoke([run(40, (i) => (i < 9 ? 'red' : 'blue'))], 1, 1, true, 2).colors)).toEqual(new Set(['red', 'blue']));
  });
  it('casts one shadow for all its colours, without the rims, and weaker at the end', () => {
    const two = smoke([run(40, (i) => (i < 9 ? 'red' : 'blue'))], 0.1, 1, true, 10);
    const count = (list: { d: string }[]) => list.reduce((n, s) => n + s.d.split('M').length - 1, 0);
    expect(count(two.shadow) * 2).toBe(count(two.shapes));
    expect(new Set(two.shadow.map((s) => s.opacity)).size).toBe(two.shadow.length);
    expect(Math.max(...two.shadow.map((s) => s.opacity))).toBe(1);
  });
  it('leaves a stretch that was not heard open', () => {
    const later = run(20).map((m) => ({ ...m, x: m.x + 100, age: 0.5 + m.age / 2 }));
    expect(puffs(smoke([run(20), later], 0.1, 1, true, 10)).filter((p) => p.x > 21 && p.x < 98)).toEqual([]);
  });
  it('is nothing for one place, and has no broken numbers for one place twice', () => {
    expect(smoke([run(1)], 1, 1, true, 10).shapes).toEqual([]);
    expect(smoke([], 1, 1, true, 10).shapes).toEqual([]);
    expect(smoke([[run(1)[0], run(1)[0]]], 1, 1, true, 10).shapes.map((s) => s.d).join()).not.toContain('NaN');
  });
  it('has no more than a few thousand puffs close in', () => {
    expect(puffs(smoke([run(200)], 0.004, 1, true, 10)).length).toBeLessThan(6000);
  });
  it('is made again at zoom steps only', () => {
    expect(plumeScale(0.1)).toBe(plumeScale(0.102));
    expect(plumeScale(0.1) / 0.1).toBeCloseTo(1, 0);
  });
});
