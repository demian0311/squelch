import { describe, expect, it } from 'vitest';
import { fromKm, groundKey, linePaths, mercator, shade, terrarium, tilesFor, toKm } from './terrain';

const boulder = { lat: 40.015, lon: -105.27 };
const palette = { shadow: '#0c1014', light: '#9aa5b1', heights: [[0, '#406040', 0], [2000, '#806040', 0.8]] as [number, string, number][] };

describe('terrain', () => {
  it('decodes terrarium heights', () => {
    expect(terrarium(128, 0, 0)).toBe(0);
    // Boulder is about 1650 m up
    expect(terrarium(134, 114, 0)).toBe(1650);
  });

  it('round-trips km and degrees', () => {
    const [lon, lat] = fromKm(boulder, 30, -20);
    const [x, y] = toKm(boulder, lon, lat);
    expect(x).toBeCloseTo(30, 6);
    expect(y).toBeCloseTo(-20, 6);
  });

  it('puts Boulder in tile 8/53/96', () => {
    const [x, y] = mercator(boulder.lon, boulder.lat, 8).map((v) => Math.floor(v / 256));
    expect([x, y]).toEqual([53, 96]);
  });

  it('covers the 400 x 150 km frame with a handful of zoom 8 tiles', () => {
    const tiles = tilesFor({ site: boulder, halfWKm: 200, halfHKm: 75 }, 8);
    expect(tiles).toContainEqual({ x: 53, y: 96 });
    expect(tiles.length).toBeGreaterThanOrEqual(4);
    expect(tiles.length).toBeLessThanOrEqual(12);
  });

  it('colours flat ground by its height', () => {
    const at = (m: number) => [...shade(new Float32Array(9).fill(m), 3, 3, 0.5, palette).slice(16, 20)];
    expect(at(1000)).toEqual([0x60, 0x60, 0x40, 102]);
    expect(at(2000)).toEqual([0x80, 0x60, 0x40, 204]);
    expect(at(4000)).toEqual(at(2000));
  });

  it('leaves flat ground at the sea and missing ground clear', () => {
    const px = shade(new Float32Array([0, 0, 0, 0, 0, 0, NaN, 0, 0]), 3, 3, 0.5, palette);
    expect(px.filter((_, i) => i % 4 === 3 && px[i] > 0).length).toBe(0);
  });

  it('lights slopes facing north-west and darkens the others', () => {
    const bare = { ...palette, heights: palette.heights.map(([m, c]): [number, string, number] => [m, c, 0]) };
    // rises to the south-east, so the slope faces north-west, into the light
    const h = new Float32Array(9).map((_, i) => 1000 + ((i % 3) + Math.floor(i / 3)) * 40);
    const facing = shade(h, 3, 3, 0.5, bare).slice(16, 20);
    const away = shade(h.map((v) => 2000 - v), 3, 3, 0.5, bare).slice(16, 20);
    expect([...facing.slice(0, 3)]).toEqual([0x9a, 0xa5, 0xb1]);
    expect([...away.slice(0, 3)]).toEqual([0x0c, 0x10, 0x14]);
    expect(facing[3]).toBeGreaterThan(0);
    expect(away[3]).toBeGreaterThan(0);
  });

  it('keeps only lines that cross the frame', () => {
    const lines = {
      states: [[[-105.5, 40], [-105, 40]]] as [number, number][][],
      roads: [
        { major: 1, c: [[-105.3, 39.9], [-105.2, 40.1]] as [number, number][] },
        { major: 0, c: [[-80, 30], [-79, 31]] as [number, number][] },
      ],
    };
    const p = linePaths(lines, { site: boulder, halfWKm: 200, halfHKm: 75 });
    expect(p.states.startsWith('M')).toBe(true);
    expect(p.major.startsWith('M')).toBe(true);
    expect(p.minor).toBe('');
  });

  it('keys a shaded map by place, frame and colours', () => {
    const f = { site: boulder, halfWKm: 200, halfHKm: 75 };
    const k = groundKey(f, palette);
    expect(k).toMatch(/^[0-9a-f]{16}$/);
    expect(groundKey({ ...f }, { ...palette })).toBe(k);
    expect(groundKey({ ...f, site: { lat: 40.1, lon: -105.27 } }, palette)).not.toBe(k);
    expect(groundKey(f, { ...palette, shadow: '#000000' })).not.toBe(k);
  });
});
