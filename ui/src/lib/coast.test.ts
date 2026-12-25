import { feature } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import land from 'world-atlas/land-10m.json';
import { describe, expect, it } from 'vitest';
import { coastPath, cut, ringsOf, thin } from './coast';
import lakes from './lakes.json';
import { toKm } from './terrain';

const topo = land as unknown as Topology<{ land: GeometryCollection }>;
const rings = ringsOf(feature(topo, topo.objects.land));

/** Even-odd: is the place on land? */
function onLand(at: { lat: number; lon: number }, lat: number, lon: number, land = rings) {
  const [x, y] = toKm(at, lon, lat);
  let inside = false;
  for (const ring of coastPath(land, at, 900).split('M').slice(1)) {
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

describe('thin', () => {
  it('drops points too close together, but no small island', () => {
    expect(thin([[0, 0], [0.1, 0], [1, 0], [1, 1], [0, 1]], 0.5)).toEqual([[0, 0], [1, 0], [1, 1], [0, 1]]);
    const islet: [number, number][] = [[0, 0], [0.1, 0], [0.1, 0.1], [0, 0]];
    expect(thin(islet, 0.5)).toEqual(islet);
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
  it('has the far north the right way round', () => {
    expect(onLand({ lat: 67.85, lon: 20.2 }, 67.85, 20.2)).toBe(true); // Kiruna
    expect(onLand({ lat: 67, lon: 5 }, 67, 5)).toBe(false); // the Norwegian Sea
    expect(onLand({ lat: 67, lon: 178 }, 67, 178)).toBe(true); // Chukotka
    expect(onLand({ lat: 67, lon: -178 }, 67, 178 - 360)).toBe(true);
  });
  it('cuts lakes out of the land, not land out of the sea', () => {
    const all = [...rings, ...(lakes as [number, number][][])];
    expect(onLand({ lat: 41.8, lon: -87.6 }, 42.5, -87, all)).toBe(false); // Lake Michigan
    expect(onLand({ lat: 41.8, lon: -87.6 }, 41.8, -88, all)).toBe(true); // Chicago
    expect(onLand({ lat: 46, lon: -82 }, 45.7, -82.2, all)).toBe(true); // Manitoulin, an island in Lake Huron
    expect(onLand({ lat: 41, lon: -112.5 }, 41.1, -112.6, all)).toBe(false); // Great Salt Lake
    expect(onLand({ lat: 30.2, lon: -90.1 }, 30.2, -90.1, all)).toBe(false); // Lake Pontchartrain, water in the coastline
  });
  it('reaches across the date line', () => {
    expect(onLand({ lat: -17, lon: -179.5 }, -17.8, 178 - 360)).toBe(true); // Fiji's main island, one turn on
  });
});
