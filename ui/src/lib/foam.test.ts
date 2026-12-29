import { describe, expect, it } from 'vitest';
import { bubbles } from './foam';

/** Middle and radius of each. */
const rounds = (d: string) => [...d.matchAll(/M(-?[\d.]+) (-?[\d.]+)a([\d.]+)/g)].map(([, x, y, r]) => ({ x: Number(x) + Number(r), y: Number(y), r: Number(r) }));
const back = [{ x: 5, y: 5 }, { x: 5, y: 9 }, { x: 5, y: 35 }];

describe('bubbles', () => {
  it('get smaller and fewer from the stern back', () => {
    // a ship's own proportions: they reach some 20 hull widths
    const b = rounds(bubbles(back, 20, 1)!.over);
    const mean = (l: typeof b) => l.reduce((a, c) => a + c.r, 0) / l.length;
    const [near, far] = [b.filter((c) => c.y < 0.35), b.filter((c) => c.y > 0.65)];
    expect(near.length).toBeGreaterThan(1.3 * far.length);
    expect(mean(near)).toBeGreaterThan(1.5 * mean(far));
    expect(b.every((c) => c.y >= 0 && c.y < 1 && Math.abs(c.x) < 0.04)).toBe(true);
  });
  it('lie to both sides, and bend with the path', () => {
    const turn = Array.from({ length: 30 }, (_, i) => ({ x: 10 - 10 * Math.cos(i / 20), y: 10 * Math.sin(i / 20) }));
    const out = rounds(bubbles(turn, 10, 1)!.over).map((c) => Math.hypot(c.x * 10 - 10, c.y * 10) - 10);
    expect(Math.min(...out)).toBeLessThan(0);
    expect(Math.max(...out)).toBeGreaterThan(0);
    for (const o of out) expect(Math.abs(o)).toBeLessThan(0.7);
  });
  it('are the same at every look, and none without a path', () => {
    expect(bubbles(back, 10, 2)).toEqual(bubbles(back, 10, 2));
    expect(bubbles([back[0]], 10, 2)).toBeNull();
    expect(bubbles([back[0], back[0]], 10, 2)).toBeNull();
    expect(JSON.stringify(bubbles(back, 60, 2))).not.toContain('NaN');
  });
});
