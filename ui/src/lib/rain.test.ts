import { describe, expect, it } from 'vitest';
import { dbzOf, paint, STRENGTHS, tooClose } from './rain';
import { edgesOf, placeOf, toKm } from './terrain';

const px = (...c: [number, number, number, number][]) => new Uint8ClampedArray(c.flat());
// colours of the radar picture of 2026-12-25
const FAINT: [number, number, number, number] = [0x43, 0x5e, 0x9f, 255]; // 7 dBZ
const LIGHT: [number, number, number, number] = [0x57, 0x98, 0xc2, 255]; // 11
const HEAVY: [number, number, number, number] = [0xfc, 0xdb, 0x06, 255]; // 42
const NONE: [number, number, number, number] = [0, 0, 0, 0];

describe('rain', () => {
  it('reads the strength off the radar colours', () => {
    expect(dbzOf(0x57, 0x98, 0xc2)).toBe(11);
    expect(dbzOf(0xf2, 0x02, 0x02)).toBe(48);
    // between two of the scale's colours
    expect(dbzOf(0xff, 0x8e, 0x00)).toBeGreaterThanOrEqual(35);
  });
  it('drops the faintest echoes and draws the rest in one colour', () => {
    const { px: out, wet } = paint([px(FAINT, LIGHT, HEAVY, NONE)], '#cda4ff');
    expect(wet).toBe(true);
    expect([out[3], out[7], out[11], out[15]]).toEqual([0, Math.round(255 * STRENGTHS[0].opacity), Math.round(255 * STRENGTHS[2].opacity), 0]);
    expect([...out.slice(4, 7)]).toEqual([0xcd, 0xa4, 0xff]);
    expect([...out.slice(8, 11)]).toEqual([0xcd, 0xa4, 0xff]);
  });
  it('is dry with only faint echoes, and keeps the stronger of two pictures', () => {
    expect(paint([px(FAINT, NONE)], '#cda4ff').wet).toBe(false);
    const a = paint([px(HEAVY, LIGHT), px(LIGHT, HEAVY)], '#cda4ff').px;
    expect(a[3]).toBe(a[7]);
  });
  it('goes when the map is so close that its squares are blocks', () => {
    // half heights on a map 600 px high
    const at = (halfKm: number) => tooClose((2 * halfKm) / 600);
    expect(at(9)).toBe(true);
    expect(at(60)).toBe(false);
  });
  it('lies on the map where its edges in degrees are', () => {
    const f = { site: { lat: 44, lon: -69 }, halfWKm: 540, halfHKm: 270 };
    const at = { lat: 42, lon: -71 };
    const p = placeOf(at, f);
    const b = edgesOf(f);
    expect([p.x, p.y]).toEqual(toKm(at, b.west, b.north));
    expect(p.x + p.w).toBeCloseTo(toKm(at, b.east, b.south)[0], 6);
  });
});
