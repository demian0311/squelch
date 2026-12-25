import { describe, expect, it, vi } from 'vitest';
import file from '../../../data/harbours.json?raw';
import { decodeTile, Harbours, holds, portsIn, readPorts, RETRY_MS, tileBox, tilesIn, tileZoom } from './harbour';
import type { Box } from './terrain';

const box = (lat: number, lon: number, half = 0.01): Box => ({ north: lat + half, south: lat - half, west: lon - half, east: lon + half });
const PORTS = readPorts(file);
const SEA = box(15, -75);
const settle = () => new Promise((r) => setTimeout(r));

// a small vector tile, written by hand from the Mapbox Vector Tile 2.1 encoding
const bytes = (field: number, b: number[]) => [(field << 3) | 2, b.length, ...b];
const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
const zig = (n: number) => (n < 0 ? -2 * n - 1 : 2 * n);
const feature = (type: number, value: number, geometry: number[]) => bytes(2, [...bytes(2, [0, value]), 3 << 3, type, ...bytes(4, geometry)]);
const layer = (name: string, classes: string[], features: number[][]) =>
  bytes(3, [...bytes(1, text(name)), ...features.flat(), ...bytes(3, text('class')), ...classes.flatMap((c) => bytes(4, bytes(1, text(c)))), 5 << 3, 0x80, 0x20]);
const square = [9, zig(1), zig(2), (3 << 3) | 2, zig(5), zig(0), zig(0), zig(5), zig(-5), zig(0), 15];
const line = [9, zig(3), zig(3), (1 << 3) | 2, zig(4), zig(-1)];
const TILE = new Uint8Array([
  ...layer('water', ['ocean', 'swimming_pool'], [feature(3, 0, square), feature(3, 1, square)]),
  ...layer('transportation', ['pier', 'primary', 'service'], [feature(3, 0, square), feature(2, 1, line), feature(2, 2, line)]),
]);
const TILE64 = btoa(String.fromCharCode(...TILE));

describe('decodeTile', () => {
  it('keeps water, piers and main roads, and drops pools and small roads', () => {
    expect(decodeTile(TILE)).toEqual({ units: 4096, water: 'M1 2l5 0l0 5l-5 0z', pier: 'M1 2l5 0l0 5l-5 0z', road: 'M3 3l4 -1' });
  });
  it('throws on a tile that is cut short', () => {
    expect(() => decodeTile(TILE.slice(0, 40))).toThrow();
  });
});

describe('tiles', () => {
  it('are finer close in and none far out', () => {
    expect([1, 4, 5, 16, 17].map(tileZoom)).toEqual([14, 14, 12, 12, null]);
  });
  it('cover the view, middle first', () => {
    const t = tilesIn(SEA, 14);
    expect(holds(tileBox(t[0]), { lat: 15, lon: -75 })).toBe(true);
    for (const [lat, lon] of [[SEA.north, SEA.west], [SEA.south, SEA.east]]) expect(t.some((x) => holds(tileBox(x), { lat, lon }))).toBe(true);
  });
  it('are not asked for where a downloaded port lies', () => {
    expect(tilesIn(SEA, 14, [box(15, -75, 1)])).toEqual([]);
  });
});

describe('the ports to download', () => {
  it('each have water and a box', () => {
    for (const p of PORTS) {
      expect(p.water, p.id).toMatch(/^M/);
      expect(p.north > p.south && p.east > p.west, p.id).toBe(true);
    }
    expect(new Set(PORTS.map((p) => p.id)).size).toBe(PORTS.length);
  });
  it('are found by place', () => {
    expect(portsIn(PORTS, box(28.41, -80.61)).map((p) => p.id)).toContain('port-canaveral');
    expect(portsIn(PORTS, SEA)).toEqual([]);
  });
});

describe('Harbours', () => {
  it('draws a downloaded port with no network, and asks for no tile there',  () => {
    const tile = vi.fn(async () => null);
    const h = new Harbours(tile, () => {}, () => PORTS);
    const view = box(28.41, -80.61);
    h.want(view, 1);
    expect(h.pieces(view, 1).map((p) => p.id)).toEqual(['port-canaveral']);
    expect(tile).not.toHaveBeenCalled();
  });
  it('asks for 4 tiles at once, once each, and shows them', async () => {
    let now = 0;
    let most = 0;
    const tile = vi.fn(async () => {
      most = Math.max(most, ++now);
      await settle();
      now--;
      return TILE64;
    });
    const h = new Harbours(tile, () => {}, () => []);
    const n = tilesIn(SEA, 14).length;
    h.want(SEA, 1);
    h.want(SEA, 1);
    await vi.waitFor(() => expect(h.pieces(SEA, 1)).toHaveLength(n));
    h.want(SEA, 1);
    expect(tile).toHaveBeenCalledTimes(n);
    expect(most).toBe(4);
  });
  it('waits before it asks again for a tile it could not have', async () => {
    const tile = vi.fn(async () => null);
    const h = new Harbours(tile, () => {}, () => []);
    const one = box(15, -75, 0.0001);
    const n = tilesIn(one, 14).length;
    h.want(one, 1);
    await settle();
    h.want(one, 1);
    expect(tile).toHaveBeenCalledTimes(n);
    h.want(one, 1, Date.now() + RETRY_MS + 1000);
    expect(tile).toHaveBeenCalledTimes(2 * n);
  });
  it('asks for nothing far out', () => {
    const tile = vi.fn(async () => null);
    const h = new Harbours(tile, () => {}, () => PORTS);
    h.want(box(28.41, -80.61, 1), 100);
    expect(tile).not.toHaveBeenCalled();
    expect(h.pieces(box(28.41, -80.61, 1), 100)).toEqual([]);
  });
});
