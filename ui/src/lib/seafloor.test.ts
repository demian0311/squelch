import { describe, expect, it } from 'vitest';
import depthUrl from './depth.png?inline';
import { toKm } from './terrain';
import { BANDS, seaFrame, seaPixels, STEPS, type Depths } from './seafloor';

/** `depth.png` as `depth.py` writes it: one grey byte a pixel, one block of data, each row the difference to its left. */
async function read(): Promise<Depths> {
  const f = await (await fetch(depthUrl)).arrayBuffer();
  const at = new DataView(f);
  const [w, h] = [at.getUint32(16), at.getUint32(20)];
  const block = new Blob([f.slice(41, 41 + at.getUint32(33))]).stream().pipeThrough(new DecompressionStream('deflate'));
  const raw = new Uint8Array(await new Response(block).arrayBuffer());
  const codes = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0, v = 0; x < w; x++) codes[y * w + x] = v = (v + raw[y * (w + 1) + 1 + x]) & 255;
  return { w, h, codes };
}
const world = await read();
const COLOURS = BANDS.map((_, i) => `#${(i + 1).toString(16).padStart(2, '0')}0000`);
/** the band at a place, 1 for the shallowest; 0 for no sea */
function band(lat: number, lon: number) {
  const p = seaPixels(world, { site: { lat, lon }, halfWKm: 1, halfHKm: 1 }, 1, 1, COLOURS);
  return p[3] ? p[0] : 0;
}

describe('depth.png', () => {
  it('has the shape of the sea floor', () => {
    expect(world.codes.reduce((a, b) => Math.max(a, b), 0)).toBeLessThanOrEqual(STEPS * BANDS.length);
    expect(band(24.3, -78.6)).toBe(1); // Great Bahama Bank
    expect(band(19.8, -66.7)).toBe(7); // Puerto Rico Trench
    expect(band(11.37, 142.6)).toBe(7); // Challenger Deep
    expect(band(27, -70)).toBe(5); // the Atlantic east of the Bahamas
  });
  it('holds the seas behind narrow straits, and no lake', () => {
    for (const [lat, lon] of [[35, 18], [43, 34], [58, 20], [20, 38.5], [27, 51], [41, 51], [60, -86]]) expect(band(lat, lon)).toBeGreaterThan(0);
    for (const [lat, lon] of [[47.7, -87.5], [43, -87], [53.5, 108], [39.7, -105], [36.2, -116.8]]) expect(band(lat, lon)).toBe(0);
  });
});

describe('seaFrame', () => {
  it('holds a turned map at its widest', () => {
    // the box round a view 800 km to the top and 1.5 times as wide, at 45 degrees
    const r = (800 + 1200) * Math.SQRT1_2;
    for (const lat of [-40, 0, 25, 60]) {
      const kmPerDeg = toKm({ lat, lon: 0 }, 1, lat)[0];
      const b = { north: lat + r / 111.2, south: lat - r / 111.2, west: -r / kmPerDeg, east: r / kmPerDeg };
      const { site, halfWKm, halfHKm } = seaFrame(b);
      const [x0, y0] = toKm(site, b.west, b.north);
      const [x1, y1] = toKm(site, b.east, b.south);
      expect([-x0 <= halfWKm, x1 <= halfWKm, -y0 <= halfHKm, y1 <= halfHKm]).toEqual([true, true, true, true]);
    }
  });
});

describe('seaPixels', () => {
  const small = (rows: number[][]): Depths => ({ w: rows[0].length, h: rows.length, codes: Uint8Array.from(rows.flat()) });
  it('is clear where no sea is near, and takes depth only from the sea beside land', () => {
    const d = small([[0, 0, 0, 0, STEPS + 5, STEPS + 5, 0, 0]]);
    const p = seaPixels(d, { site: { lat: 0, lon: 0 }, halfWKm: 20015, halfHKm: 1 }, 8, 1, COLOURS);
    const [red, alpha] = [0, 3].map((n) => [...p].filter((_, i) => i % 4 === n));
    expect(alpha.slice(0, 3)).toEqual([0, 0, 0]);
    expect(alpha.slice(4, 6)).toEqual([255, 255]);
    // the shore's own cell is the sea's depth, not a mix with the land's 0
    for (let i = 0; i < 8; i++) if (alpha[i]) expect(red[i]).toBe(2);
  });
  it('is the same on both sides of the date line', () => {
    const f = { halfWKm: 300, halfHKm: 150 };
    const [a, b] = [180, -180].map((lon) => seaPixels(world, { site: { lat: -18, lon }, ...f }, 60, 30, COLOURS));
    expect(a).toEqual(b);
    expect([...a].filter((v, i) => i % 4 === 3 && !v).length).toBeLessThan(200);
  });
});
