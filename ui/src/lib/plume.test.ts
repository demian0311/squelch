import { describe, expect, it } from 'vitest';
import { FADE_STEPS, foam, plume, plumeScale, smoke, stir, strength, type Run } from './plume';

const run = (n: number, color = (_: number) => 'red'): Run => Array.from({ length: n }, (_, i) => ({ x: i, y: 0, age: i / n, color: color(i) }));
const nums = (d: string) => d.match(/-?[\d.]+/g)!.map(Number);
const ys = (d: string) => nums(d).filter((_, i) => i % 2);

describe('plume', () => {
  const one = [{ half: (u: number) => 2 + 4 * u, opacity: 1 }];
  it('is wider and fainter the older it is', () => {
    const p = plume(run(40), 0.1, one);
    expect(p).toHaveLength(FADE_STEPS);
    expect(p.map((s) => s.opacity)).toEqual([...p.map((s) => s.opacity)].sort((a, b) => b - a));
    const wide = p.map((s) => Math.max(...ys(s.d)));
    expect(wide).toEqual([...wide].sort((a, b) => a - b));
    expect(strength(0)).toBe(1);
  });
  it('lies on the path, however it bends', () => {
    const bent: Run = [[0, 0], [10, 0], [10, 1], [30, 20]].map(([x, y], i) => ({ x, y, age: i / 5, color: 'red' }));
    const pts = plume(bent, 0.1, [{ half: () => 0, opacity: 1 }]).flatMap((s) => nums(s.d).reduce<number[][]>((o, v, i) => (i % 2 ? o[o.length - 1].push(v) : o.push([v]), o), []));
    for (const m of bent) expect(Math.min(...pts.map(([x, y]) => Math.hypot(x - m.x, y - m.y)))).toBeLessThan(0.02);
    for (const [x, y] of pts) expect(x > -2 && x < 33 && y > -3 && y < 23).toBe(true);
  });
  it('changes colour where the path does, however far out the map is', () => {
    const p = plume(run(40, (i) => (i < 3 ? 'red' : 'blue')), 10, one);
    expect(new Set(p.map((s) => s.fill))).toEqual(new Set(['red', 'blue']));
  });
  it('is nothing for one place, and has no broken numbers for one place twice', () => {
    expect(plume(run(1), 1, one)).toEqual([]);
    expect(plume([run(1)[0], run(1)[0]], 1, one).map((s) => s.d).join()).not.toContain('NaN');
  });
  it('costs a jet no more shapes than a small plane', () => {
    expect(smoke(run(40), 0.1, 1, true)).toHaveLength(smoke(run(40), 0.1, 1, false).length);
  });
  it('is made again at zoom steps only', () => {
    expect(plumeScale(0.1)).toBe(plumeScale(0.102));
    expect(plumeScale(0.1) / 0.1).toBeCloseTo(1, 0);
  });
});

it('foam is as wide as the hull says', () => {
  const at = (w: number) => Math.max(...foam(run(40), 0.1, w).flatMap((s) => ys(s.d)));
  expect(at(20) / at(10)).toBeCloseTo(2, 1);
});

it('foam fades to its end, though the ship was heard only a minute', () => {
  const p = foam(run(40).map((m) => ({ ...m, age: m.age / 30 })), 0.1, 20);
  const o = p.map((s) => s.opacity);
  expect(Math.max(...o)).toBeGreaterThan(0.08);
  expect(Math.min(...o)).toBeLessThan(0.005);
});

describe('stir', () => {
  const back = [{ x: 5, y: 5 }, { x: 5, y: 9 }, { x: 5, y: 15 }];
  it('opens from the stern to one long, the same to both sides', () => {
    const s = stir(back, 10, 1, 40)!;
    const v = nums(s.fan);
    expect(Math.min(...ys(s.fan))).toBeCloseTo(0, 3);
    expect(Math.max(...ys(s.fan))).toBeCloseTo(1, 3);
    const xs = v.filter((_, i) => i % 2 === 0);
    expect(Math.max(...xs)).toBeCloseTo(-Math.min(...xs), 3);
    expect(Math.max(...xs)).toBeGreaterThan(0.2);
  });
  it('has flecks only on a ship drawn large, and is none without a path', () => {
    expect(stir(back, 10, 1, 40)!.flecks).not.toBe('');
    expect(stir(back, 10, 1, 6)!.flecks).toBe('');
    expect(stir(back.slice(0, 1), 10, 1, 40)).toBeNull();
    expect(stir([back[0], back[0]], 10, 1, 40)).toBeNull();
    expect(JSON.stringify(stir(back, 30, 1, 40))).not.toContain('NaN');
  });
});
