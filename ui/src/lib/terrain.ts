// The local maps' hills, from elevation tiles, plus state lines and highways, in km around the listener.
// Same flat projection as repeaterPoints: x east, y south, km.

export const TILE = 256;
// bump when the shading changes, so saved maps are drawn again
const SHADE_VERSION = 7;
const EARTH_KM = 6371;
const rad = (d: number) => (d * Math.PI) / 180;

export interface Site {
  lat: number;
  lon: number;
}
export interface Frame {
  site: Site;
  halfWKm: number;
  halfHKm: number;
}

const kmPerLon = (s: Site) => (EARTH_KM * Math.PI * Math.cos(rad(s.lat))) / 180;
const KM_PER_LAT = (EARTH_KM * Math.PI) / 180;

export function toKm(s: Site, lon: number, lat: number): [number, number] {
  return [(lon - s.lon) * kmPerLon(s), (s.lat - lat) * KM_PER_LAT];
}
export function fromKm(s: Site, x: number, y: number): [number, number] {
  return [s.lon + x / kmPerLon(s), s.lat - y / KM_PER_LAT];
}

/** Degrees at the edges. */
export interface Box {
  north: number;
  west: number;
  south: number;
  east: number;
}
/** What a view `halfW` km to each side of its middle covers, on a map in km from `s`. */
export function viewBox(s: Site, v: { x: number; y: number; halfKm: number }, halfW: number): Box {
  const [west, north] = fromKm(s, v.x - halfW, v.y - v.halfKm);
  const [east, south] = fromKm(s, v.x + halfW, v.y + v.halfKm);
  return { north, west, south, east };
}

/** The edges of a picture, degrees. */
export function edgesOf({ site, halfWKm, halfHKm }: Frame): Box {
  return viewBox(site, { x: 0, y: 0, halfKm: halfHKm }, halfWKm);
}
/** Where a picture lies on a map in km from `at`. */
export function placeOf(at: Site, f: Frame): { x: number; y: number; w: number; h: number } {
  const b = edgesOf(f);
  const [x, y] = toKm(at, b.west, b.north);
  const [x2, y2] = toKm(at, b.east, b.south);
  return { x, y, w: x2 - x, h: y2 - y };
}

/** Web Mercator pixel at zoom `z` (tile size 256). */
export function mercator(lon: number, lat: number, z: number): [number, number] {
  const n = TILE * 2 ** z;
  const r = rad(Math.max(-85, Math.min(85, lat)));
  return [((lon + 180) / 360) * n, ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n];
}

/** Tiles at zoom `z` that cover the frame. */
export function tilesFor(f: Frame, z: number): { x: number; y: number }[] {
  const [w, n] = fromKm(f.site, -f.halfWKm, -f.halfHKm);
  const [e, s] = fromKm(f.site, f.halfWKm, f.halfHKm);
  const [x0, y0] = mercator(w, n, z).map((v) => Math.floor(v / TILE));
  const [x1, y1] = mercator(e, s, z).map((v) => Math.floor(v / TILE));
  const out = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push({ x, y });
  return out;
}

/** A file-name-safe key for a shaded map: place (to ~100 m), frame and colours. */
export function groundKey(f: Frame, p: Palette): string {
  const text = [SHADE_VERSION, f.site.lat.toFixed(3), f.site.lon.toFixed(3), f.halfWKm, f.halfHKm, p.shadow, p.light, ...p.heights.flat()].join('|');
  // two FNV-1a passes with different seeds: 64 bits, as hex
  const fnv = (seed: number) => {
    let h = seed;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
    return h.toString(16).padStart(8, '0');
  };
  return fnv(0x811c9dc5) + fnv(0x2f6b3c1d);
}

/** Metres from a terrarium pixel. */
export const terrarium = (r: number, g: number, b: number) => r * 256 + g + b / 256 - 32768;

export interface Palette {
  /** slopes facing away from the light */
  shadow: string;
  /** slopes facing the light */
  light: string;
  /** the land's colour by height, rising: metres, colour, how much it covers the land's own (0..1) */
  heights: [number, string, number][];
  /** the same for close views: it changes from the first metres, so a low coast has a gradient too */
  low?: [number, string, number][];
  /** rain on the map (`rainColour`) */
  rain?: string;
  /** the sea floor by depth (`seaFloor`) */
  sea?: string[];
}

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// light from the north-west, 45° up; relief exaggerated so plains still show texture
const AZIMUTH = rad(315);
const ALTITUDE = rad(45);
const EXAGGERATION = 2.2;
const LIGHT = [Math.sin(AZIMUTH) * Math.cos(ALTITUDE), Math.cos(AZIMUTH) * Math.cos(ALTITUDE), Math.sin(ALTITUDE)];

/**
 * Height colours and shaded relief for a `w` × `h` grid of heights in metres, `kmPerPx` apart, to lay over land of one
 * colour. Flat ground at sea level, and NaN heights (sea, no tile), come out transparent. Returns RGBA bytes.
 */
export function shade(heights: Float32Array, w: number, h: number, kmPerPx: number, p: Palette): Uint8ClampedArray<ArrayBuffer> {
  const [dark, lite] = [rgb(p.shadow), rgb(p.light)];
  const out = new Uint8ClampedArray(new ArrayBuffer(w * h * 4));
  const tints = p.heights.map(([m, c, a]) => [m, ...rgb(c), a]);
  const step = kmPerPx * 1000;
  const flat = Math.sin(ALTITUDE);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const e = heights[i];
      if (Number.isNaN(e)) continue;
      const at = (xx: number, yy: number) => {
        const v = heights[Math.min(h - 1, Math.max(0, yy)) * w + Math.min(w - 1, Math.max(0, xx))];
        return Number.isNaN(v) ? e : v;
      };
      const dzdx = ((at(x + 1, y) - at(x - 1, y)) / (2 * step)) * EXAGGERATION;
      const dzdy = ((at(x, y + 1) - at(x, y - 1)) / (2 * step)) * EXAGGERATION;
      // surface normal (east, north, up) against the light; the grid's y runs south
      const lit = Math.max(0, (-dzdx * LIGHT[0] + dzdy * LIGHT[1] + LIGHT[2]) / Math.hypot(dzdx, dzdy, 1));
      const d = (lit - flat) / flat;
      const c = d > 0 ? lite : dark;
      const slope = Math.min(1, Math.abs(d) * 1.6) * (d > 0 ? 0.55 : 0.9);
      let k = 0;
      while (k < tints.length - 2 && e > tints[k + 1][0]) k++;
      const [lo, hi] = [tints[k], tints[k + 1]];
      const t = Math.min(1, Math.max(0, (e - lo[0]) / (hi[0] - lo[0])));
      // the slope's colour over the height's
      const under = (lo[4] + (hi[4] - lo[4]) * t) * (1 - slope);
      const alpha = slope + under;
      if (!alpha) continue;
      for (let j = 0; j < 3; j++) out[i * 4 + j] = (c[j] * slope + (lo[j + 1] + (hi[j + 1] - lo[j + 1]) * t) * under) / alpha;
      out[i * 4 + 3] = 255 * alpha;
    }
  }
  return out;
}

export interface Lines {
  states: [number, number][][];
  roads: { major: number; c: [number, number][] }[];
}

/** SVG path data in km for the lines that cross the frame. */
export function linePaths(lines: Lines, f: Frame): { states: string; major: string; minor: string } {
  const margin = 1.2;
  const inView = ([x, y]: [number, number]) => Math.abs(x) <= f.halfWKm * margin && Math.abs(y) <= f.halfHKm * margin;
  const path = (line: [number, number][]) => {
    const pts = line.map(([lon, lat]) => toKm(f.site, lon, lat));
    if (!pts.some(inView)) return '';
    return 'M' + pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L');
  };
  return {
    states: lines.states.map(path).join(''),
    major: lines.roads.filter((r) => r.major).map((r) => path(r.c)).join(''),
    minor: lines.roads.filter((r) => !r.major).map((r) => path(r.c)).join(''),
  };
}
