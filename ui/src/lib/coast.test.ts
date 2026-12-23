import { feature } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import land from 'world-atlas/land-10m.json';
import { describe, expect, it } from 'vitest';
import { coastPath, cut, ringsOf } from './coast';
import { toKm } from './terrain';

const topo = land as unknown as Topology<{ land: GeometryCollection }>;
const rings = ringsOf(feature(topo, topo.objects.land));

/** Even-odd: is the place on land? */
function onLand(at: { lat: number; lon: number }, lat: number, lon: number) {
  const [x, y] = toKm(at, lon, lat);
  let inside = false;
  for (const ring of coastPath(rings, at, 900).split('M').slice(1)) {
    const p = ring.replace('Z', '').split('L').map((s) => s.split(' ').map(Number));
    p.forEach((b, i) => {
      const a = p[(i || p.length) - 1];
      if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    });
  }
  return inside;
}

describe('cut', () => {
  it('cuts a ring at the square', () => {
    const c = cut([[-5, -5], [50, -5], [50, 5], [-5, 5]], 10);
    expect([Math.max(...c.map((p) => p[0])), Math.min(...c.map((p) => p[0]))]).toEqual([10, -5]);
    expect(cut([[20, 20], [30, 20], [30, 30]], 10)).toEqual([]);
  });
});

describe('coastPath', () => {
  const at = { lat: 20.5, lon: -87 };
  it('has land where there is land, and sea where there is sea', () => {
    expect(onLand(at, 20.42, -86.9)).toBe(true); // Cozumel
    expect(onLand(at, 20.6, -87.4)).toBe(true); // Yucatan
    expect(onLand(at, 20.55, -87.02)).toBe(false); // the channel between them
    expect(onLand(at, 20, -85)).toBe(false);
    expect(onLand(at, 22, -79.5)).toBe(true); // Cuba
  });
  it('reaches across the date line', () => {
    expect(onLand({ lat: -17, lon: -179.5 }, -17.8, 178 - 360)).toBe(true); // Fiji's main island, one turn on
  });
});
