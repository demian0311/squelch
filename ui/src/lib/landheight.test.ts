import { describe, expect, it } from 'vitest';
import { LandHeights } from './landheight';
import { TILE } from './terrain';

const settle = () => new Promise((r) => setTimeout(r, 5));
const DENVER: [number, number] = [-104.99, 39.74];
const flat = (m: number) => new Int16Array(TILE * TILE).fill(m);

describe('LandHeights', () => {
  it('knows a height once its tile came, and asks for each tile once', async () => {
    const asked: string[] = [];
    let came = 0;
    const h = new LandHeights(async (z, x, y) => (asked.push(`${z}/${x}/${y}`), 'u'), () => came++, async () => flat(1600));
    expect(h.feet(...DENVER)).toBeNull();
    h.want([DENVER, [-104.98, 39.73]]);
    h.want([DENVER]);
    await settle();
    expect(asked).toEqual(['8/53/97']);
    expect(came).toBe(1);
    expect(h.feet(...DENVER)).toBeCloseTo(5249, 0);
    h.want([DENVER]);
    await settle();
    expect(asked.length).toBe(1);
  });
  it('reads the pixel under the place', async () => {
    // west to east across the tile
    const h = new LandHeights(async () => 'u', () => {}, async () => Int16Array.from({ length: TILE * TILE }, (_, i) => i % TILE));
    h.want([DENVER]);
    await settle();
    expect(h.feet(-105.3, 39.74)!).toBeLessThan(h.feet(-104.7, 39.74)!);
  });
  it('waits before it tries a missing tile again, and still fetches the others', async () => {
    let asked = 0;
    const h = new LandHeights(async (_, x) => (asked++, x === 53 ? null : 'u'), () => {}, async () => flat(10));
    h.want([DENVER, [-80, 26]]);
    await settle();
    expect(asked).toBe(2);
    expect(h.feet(-80, 26)).not.toBeNull();
    h.want([DENVER]);
    await settle();
    expect(asked).toBe(2);
    h.want([DENVER], Date.now() + 61_000);
    await settle();
    expect(asked).toBe(3);
  });
});
