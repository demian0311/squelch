import { feature } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import land from 'world-atlas/land-10m.json';
import { describe, expect, it } from 'vitest';
import { ringsOf } from './coast';
import json from './places.json';
import { clip, coastIn, crossings, LINE, NAME_PX, nameLines, nameWidth, namesIn, placeNames, viewStep, type Edge, type Places, type Shown, type Spot } from './places';
import { turned } from './ships';
import { toKm } from './terrain';

const places = json as unknown as Places;
const topo = land as unknown as Topology<{ land: GeometryCollection }>;
const rings = ringsOf(feature(topo, topo.objects.land));
const TALL = 480;
// the owner's view of 2026-12-24
const bahamas: Shown = { lat: 25.35, lon: -75.34, halfKm: 361, aspect: 1.33, up: 0 };
const named = (v: Shown, seas = true) => namesIn(places, rings, v, (2 * v.halfKm) / TALL, seas);
const names = (v: Shown, seas = true) => named(v, seas).map((n) => n.name);

describe('namesIn', () => {
  it('names the sea, the nation and the larger islands round the Bahamas', () => {
    const got = names(bahamas);
    for (const n of ['North Atlantic Ocean', 'The Bahamas', 'Andros', 'Abaco Islands', 'Eleuthera', 'New Providence', 'Long Island']) expect(got).toContain(n);
    expect(got).not.toContain('Castaway Cay');
    expect(got.filter((n) => n === 'Andros')).toHaveLength(1);
  });
  it('names small islands close in, and no sea in a harbour', () => {
    const at: Shown = { ...bahamas, lat: 26.08, lon: -77.53, halfKm: 12 };
    expect(names(at)).toContain('Castaway Cay');
    expect(named(at, false).some((n) => n.kind === 'sea')).toBe(false);
  });
  it('shows the Sargasso Sea zoomed out', () => {
    expect(names({ ...bahamas, halfKm: 800 })).toContain('Sargasso Sea');
  });
  it('works across the date line', () => {
    expect(names({ lat: -17, lon: 179.9, halfKm: 300, aspect: 1.33, up: 0 })).toEqual(expect.arrayContaining(['Viti Levu', 'Vanua Levu', 'South Pacific Ocean']));
  });
  it('never names a big island after an islet beside it', () => {
    const big = places.islands.filter((i) => i[3] > 250).map((i) => i[0]);
    expect(big).toContain('Hispaniola');
    expect(big).not.toContain('Nosy Lonjo');
  });
});

describe('viewStep', () => {
  it('holds while a ship creeps along', () => {
    const v = viewStep(bahamas);
    expect(viewStep({ ...v, lat: v.lat + 0.02, lon: v.lon - 0.02 })).toEqual(v);
    expect(viewStep({ ...v, lat: v.lat + 1 })).not.toEqual(v);
  });
});

describe('nameLines', () => {
  it('puts a long name on even lines', () => {
    expect(nameLines('nation', 'US Naval Base Guantanamo Bay')).toEqual(['US Naval Base', 'Guantanamo Bay']);
    expect(nameLines('nation', 'Turks and Caicos Islands')).toEqual(['Turks and', 'Caicos Islands']);
    expect(nameLines('island', 'Isla de la Juventud')).toEqual(['Isla de la', 'Juventud']);
  });
  it('leaves short names, one long word and seas on one line', () => {
    expect(nameLines('nation', 'Cayman Islands')).toEqual(['Cayman Islands']);
    expect(nameLines('island', 'Kapingamarangiatoll')).toEqual(['Kapingamarangiatoll']);
    expect(nameLines('sea', 'North Atlantic Ocean')).toEqual(['North Atlantic Ocean']);
  });
  it('loses no word of any name', () => {
    for (const [name] of [...places.nations, ...places.islands]) expect(nameLines('nation', name).join(' ')).toBe(name);
  });
});

describe('placeNames', () => {
  const k = (2 * bahamas.halfKm) / TALL;
  const W = bahamas.halfKm * bahamas.aspect;
  const view: [number, number, number, number] = [-W, -bahamas.halfKm, W, bahamas.halfKm];
  const spotAt = (up: number) => (lon: number, lat: number) => {
    const [x, y] = toKm(bahamas, lon, lat);
    return turned({ x, y }, up);
  };
  it('keeps names apart and inside the view, turned or not', () => {
    for (const up of [0, 130]) {
      const got = placeNames(named({ ...bahamas, up }), spotAt(up), [], view, k);
      expect(got.length).toBeGreaterThan(8);
      for (const n of got) {
        const w = (Math.max(...n.lines.map((l) => nameWidth(n.kind, l))) / 2) * k;
        expect(n.x - w).toBeGreaterThanOrEqual(-W);
        expect(n.x + w).toBeLessThanOrEqual(W);
        for (const m of got) if (m !== n) expect(Math.abs(m.x - n.x) >= w || Math.abs(m.y - n.y) > 8 * k).toBe(true);
      }
    }
  });
  it('centres two lines where one line would be', () => {
    const at = (name: string) => placeNames([{ kind: 'nation', name, at: [{ lon: bahamas.lon, lat: bahamas.lat }], size: 0 }], spotAt(0), [], view, k)[0];
    const [one, two] = [at('Cuba'), at('Dominican Republic')];
    expect(two.lines).toHaveLength(2);
    expect((two.y + (two.y + 14 * 1.1 * k)) / 2).toBeCloseTo(one.y);
  });
  it('gives a ship the room: the name moves, or goes', () => {
    const one: Spot[] = [{ kind: 'island', name: 'Abaco', at: [{ lon: bahamas.lon, lat: bahamas.lat }], size: 40 }];
    const free = placeNames(one, spotAt(0), [], view, k)[0];
    expect(placeNames(one, spotAt(0), [[0, -20, 200, 20]], view, k)[0].x).toBeLessThan(free.x);
    expect(placeNames(one, spotAt(0), [view], view, k)).toEqual([]);
  });
  it('lets no coast and no line through a name, turned or not', () => {
    const near: Shown = { lat: 21, lon: -64.2, halfKm: 385, aspect: 1.25, up: 0 };
    for (const v of [bahamas, near])
      for (const up of [0, 130]) {
        const at = { ...v, up };
        const px = (2 * v.halfKm) / TALL;
        const spot = (lon: number, lat: number) => {
          const [x, y] = toKm(v, lon, lat);
          return turned({ x, y }, up);
        };
        const box: [number, number, number, number] = [-v.halfKm * v.aspect, -v.halfKm, v.halfKm * v.aspect, v.halfKm];
        const edge = ([lon0, lat0, lon1, lat1]: Edge): Edge => {
          const [a, b] = [spot(lon0, lat0), spot(lon1, lat1)];
          return [a.x, a.y, b.x, b.y];
        };
        const edges = [...coastIn(rings, at, px), [v.lon - 20, 23.436, v.lon + 20, 23.436] as Edge].map(edge);
        const got = placeNames(named(at), spot, [], box, px, crossings(edges, box, px));
        expect(got.length).toBeGreaterThan(5);
        for (const n of got) {
          const w = (Math.max(...n.lines.map((l) => nameWidth(n.kind, l))) / 2) * px;
          const size = NAME_PX[n.kind] * px;
          const b: Edge = [n.x - w, n.y - size * 0.8, n.x + w, n.y + size * ((n.lines.length - 1) * LINE + 0.1)];
          expect(edges.filter((e) => clip(e, b)), n.name).toEqual([]);
        }
      }
  });
  it('takes a name off a coast to the water beside it, and leaves out one with no clear place', () => {
    const one: Spot[] = [{ kind: 'nation', name: 'Anguilla', at: [{ lon: bahamas.lon, lat: bahamas.lat }], size: 0 }];
    const islet: Edge[] = [[-3, 0, 3, 0]];
    expect(placeNames(one, spotAt(0), [], view, k, crossings(islet, view, k))[0].x).toBeGreaterThan(3);
    expect(placeNames(one, spotAt(0), [], view, k, () => true)).toEqual([]);
  });
});
