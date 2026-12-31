// The hills of the local maps as a PNG to lay over the land: the coastline says where land is, the elevation tiles only
// shade it. The tiles hold submerged reefs above 0 m, so land read from them had islands that do not exist (#118).
// Pictures stand on one grid for every map, so the maps share them and a moving ship does not need a new one each km.
// Best effort, cached in memory and on disk. No tiles, no hills.
import * as api from './api';
import { coastPath } from './coast';
import { keepNewest } from './radio';
import { fromKm, groundKey, mercator, shade, terrarium, tilesFor, TILE, toKm, type Box, type Frame, type Palette } from './terrain';
import type { Land } from './world';

export interface Level {
  halfHKm: number;
  zoom: number;
  /** coloured by the palette's `low` heights */
  low?: boolean;
}
/** Each level is twice as wide as the one before, one tile zoom out, in the same number of pixels. */
export const LEVELS: Level[] = [
  { halfHKm: 135, zoom: 9 },
  { halfHKm: 270, zoom: 8 },
  { halfHKm: 540, zoom: 7 },
  { halfHKm: 1080, zoom: 6 },
];
/** The hills' own levels go closer (#136). Rain and the sea floor stay on `LEVELS`: they have nothing finer to show. */
export const HILL_LEVELS: Level[] = [{ halfHKm: 16.875, zoom: 12, low: true }, { halfHKm: 33.75, zoom: 11, low: true }, { halfHKm: 67.5, zoom: 10 }, ...LEVELS];
const WIDE = 2;
const HEIGHT_PX = 800;
/** the grid's cells are this share of a picture, so a view of up to 3/4 of it fits in one */
const CELL = 0.25;
/** tiles asked for at one time: a browser opens 6 connections to a served radio, and the feed needs one (seen starved at 8) */
const AT_ONCE = 3;
/** a first, rough picture is made from tiles this many zooms out: about 8 in place of 60 */
const ROUGH_OUT = 2;
/** rough pictures are ready for this many levels wider than the one on the map */
const AHEAD = 2;
/** an uncut picture has hills this far past the coastline, km: the real shore can be that far out */
const PAST_COAST_KM = 3;

/** The view is all inside the picture. */
export function holds({ site, halfWKm, halfHKm }: Frame, b: Box): boolean {
  const [x0, y0] = toKm(site, b.west, b.north);
  const [x1, y1] = toKm(site, b.east, b.south);
  return x0 >= -halfWKm && x1 <= halfWKm && y0 >= -halfHKm && y1 <= halfHKm;
}

/** The picture that holds the view: the closest level that can, on the grid. */
export function hillsFor(b: Box, levels = LEVELS): { frame: Frame; level: Level } {
  const mid: [number, number] = [(b.west + b.east) / 2, (b.north + b.south) / 2];
  let last!: { frame: Frame; level: Level };
  for (const level of levels) {
    const { halfHKm } = level;
    const halfWKm = halfHKm * WIDE;
    const origin = { lat: 0, lon: 0 };
    const [, dLat] = fromKm(origin, 0, -halfHKm * 2 * CELL);
    const lat = Math.max(-80, Math.min(80, Math.round(mid[1] / dLat) * dLat));
    const [dLon] = fromKm({ lat, lon: 0 }, halfWKm * 2 * CELL, 0);
    const site = { lat, lon: Math.round(mid[0] / dLon) * dLon };
    last = { frame: { site, halfWKm, halfHKm }, level };
    if (holds(last.frame, b)) break;
  }
  return last;
}

const coasts = new Map<string, string>();
const COASTS = 12;
/** the coast goes this much past the picture, so its cut edge stays out of view */
const PAST = 1.1;
/** steps along the coast smaller than this share of the picture's half height are less than a pixel */
const STEP = 1 / 1500;
/** The land round a picture's middle as an SVG path in km from it. All of it is far more than a view shows, and slow to draw. */
export function coastFor({ site, halfWKm, halfHKm }: Frame, land: Land): string {
  const key = `${site.lat} ${site.lon} ${halfHKm}`;
  const d = coasts.get(key) ?? coastPath(land, site, halfWKm * PAST, halfHKm * STEP);
  coasts.delete(key);
  coasts.set(key, d);
  if (coasts.size > COASTS) coasts.delete(coasts.keys().next().value!);
  return d;
}

/** The palette with the level's own height colours. */
export const coloursAt = (p: Palette, { low }: Level): Palette => (low && p.low ? { ...p, heights: p.low } : p);
const keyOf = (f: Frame, p: Palette, uncut: boolean) => groundKey(f, p) + (uncut ? 'u' : '');

const memory = new Map<string, string>();
const HILLS = 12;
/** The hills if they are in memory. Asking makes them the newest, so a picture on a map is not the one dropped. */
export function hillsNow(f: Frame, p: Palette, uncut = false) {
  const key = keyOf(f, p, uncut);
  const url = memory.get(key);
  if (url) keepNewest(memory, key, url, HILLS);
  return url ?? null;
}

const roughs = new Map<string, { url: string; frame: Frame; colours: string }>();
const ROUGHS = 6;
const coloursOf = (p: Palette) => JSON.stringify([p.shadow, p.light, p.heights]);
/** A rough picture made ahead (`readyWider`) that fills the view, as wide as the one it waits for. Cut to the coastline. */
export function roughNow(b: Box, { halfHKm }: Level, p: Palette) {
  const colours = coloursOf(p);
  return [...roughs.values()].find((r) => r.frame.halfHKm === halfHKm && r.colours === colours && holds(r.frame, b)) ?? null;
}

const loadImage = (src: string) =>
  new Promise<HTMLImageElement | null>((res) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => res(null);
    i.src = src;
  });

/** A picture and the place it covers. */
export interface Picture {
  url: string;
  frame: Frame;
}

export interface Hills {
  /** a PNG data URL; null with no land, or no tiles */
  url: string | null;
  /** no tile was missing */
  whole: boolean;
}

async function draw(f: Frame, p: Palette, zoom: number, land: Land, uncut: boolean, stale: () => boolean, atOnce = AT_ONCE, first?: Promise<unknown>): Promise<Hills> {
  const perKm = HEIGHT_PX / (2 * f.halfHKm);
  const h = HEIGHT_PX;
  const w = HEIGHT_PX * WIDE;
  const canvas = (cw: number, ch: number) => {
    const c = document.createElement('canvas');
    c.width = cw;
    c.height = ch;
    return c.getContext('2d', { willReadFrequently: true })!;
  };
  const g = canvas(w, h);
  const coast = new Path2D(coastFor(f, land));
  g.setTransform(perKm, 0, 0, perKm, w / 2, h / 2);
  g.fill(coast, 'evenodd');
  if (uncut) {
    g.lineWidth = 2 * PAST_COAST_KM;
    g.stroke(coast);
  }
  const isLand = g.getImageData(0, 0, w, h).data;

  // where each row and column falls in the tiles; tiles with no land are not asked for
  const tiles = tilesFor(f, zoom);
  const x0 = Math.min(...tiles.map((t) => t.x));
  const y0 = Math.min(...tiles.map((t) => t.y));
  const cols = Math.max(...tiles.map((t) => t.x)) - x0 + 1;
  const rows = Math.max(...tiles.map((t) => t.y)) - y0 + 1;
  const mx = Float64Array.from({ length: w }, (_, x) => mercator(fromKm(f.site, (x + 0.5) / perKm - f.halfWKm, 0)[0], 0, zoom)[0] - x0 * TILE);
  const my = Float64Array.from({ length: h }, (_, y) => mercator(0, fromKm(f.site, 0, (y + 0.5) / perKm - f.halfHKm)[1], zoom)[1] - y0 * TILE);
  const wanted = new Set<number>();
  for (let y = 0; y < h; y++) {
    const row = Math.floor(my[y] / TILE) * cols;
    for (let x = 0; x < w; x++) if (isLand[(y * w + x) * 4 + 3]) wanted.add(row + Math.floor(mx[x] / TILE));
  }
  if (!wanted.size) return { url: null, whole: true };

  const mw = cols * TILE;
  const mh = rows * TILE;
  const mosaic = canvas(mw, mh);
  const queue = [...wanted];
  const round = 2 ** zoom;
  let came = 0;
  let missed = 0;
  const fetchSome = async () => {
    for (let k = queue.pop(); k !== undefined; k = queue.pop()) {
      // the map has moved on: leave the network to the view it shows now
      if (stale()) return;
      // no network: do not try the rest
      if (!came && missed >= AT_ONCE) return;
      const [tx, ty] = [k % cols, Math.floor(k / cols)];
      // past the date line the tiles start again
      const url = await api.terrainTile(zoom, (((x0 + tx) % round) + round) % round, y0 + ty).catch(() => null);
      const img = url && (await loadImage(url));
      if (!img) {
        missed++;
        continue;
      }
      mosaic.drawImage(img, tx * TILE, ty * TILE);
      came++;
    }
  };
  if (first) {
    // one at a time beside the rough picture, all of them once it is done; saved tiles need no more than the one
    const one = fetchSome();
    const rest = Promise.race([first, one]);
    await Promise.all([one, ...Array.from({ length: AT_ONCE - 1 }, () => rest.then(fetchSome))]);
  } else await Promise.all(Array.from({ length: atOnce }, fetchSome));
  if (!came || stale()) return { url: null, whole: false };
  const px = mosaic.getImageData(0, 0, mw, mh).data;
  // the sea floor is flat here, else a coast would be shaded as a cliff
  const at = (x: number, y: number) => {
    const k = (y * mw + x) * 4;
    return x < 0 || y < 0 || x >= mw || y >= mh || px[k + 3] === 0 ? NaN : Math.max(0, terrarium(px[k], px[k + 1], px[k + 2]));
  };
  const heights = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = my[y] - 0.5;
    const iy = Math.floor(fy);
    const ty = fy - iy;
    for (let x = 0; x < w; x++) {
      // between the four nearest heights; beside a missing tile, the nearest alone
      const fx = mx[x] - 0.5;
      const ix = Math.floor(fx);
      const tx = fx - ix;
      const v = (at(ix, iy) * (1 - tx) + at(ix + 1, iy) * tx) * (1 - ty) + (at(ix, iy + 1) * (1 - tx) + at(ix + 1, iy + 1) * tx) * ty;
      heights[y * w + x] = Number.isNaN(v) ? at(Math.round(fx), Math.round(fy)) : v;
    }
  }
  g.resetTransform();
  g.putImageData(new ImageData(shade(heights, w, h, 1 / perKm, p), w, h), 0, 0);
  // cut to the coast here, once: a clip path would cost on every redraw of the map
  if (!uncut) {
    // the land's own colour under the hills: two see-through pictures would let the bare land show while one fades (#158)
    g.globalCompositeOperation = 'destination-over';
    g.fillStyle = p.heights[0][1];
    g.fillRect(0, 0, w, h);
    g.setTransform(perKm, 0, 0, perKm, w / 2, h / 2);
    g.globalCompositeOperation = 'destination-in';
    g.fill(coast, 'evenodd');
  }
  return { url: g.canvas.toDataURL('image/png'), whole: came === wanted.size };
}

/** The frame's hills from memory, the disk, or drawn and saved. One with a tile missing is not kept, so it is tried again.
 * `uncut`: past the coastline too, for a map that draws finer water over them. `stale`: nobody waits for them any more.
 * `rough` gets a quick picture of the whole frame, if all its tiles come before the hills do. */
export async function loadHills(f: Frame, p: Palette, level: Level, land: Land, uncut = false, stale = () => false, rough?: (url: string) => void): Promise<Hills> {
  const key = keyOf(f, p, uncut);
  const kept = memory.get(key) ?? (await api.ground(key).catch(() => null));
  if (kept) {
    keepNewest(memory, key, kept, HILLS);
    return { url: kept, whole: true };
  }
  let done = false;
  const over = () => done || stale();
  const first = rough && draw(f, p, level.zoom - ROUGH_OUT, land, uncut, over, AT_ONCE - 1).then(({ url, whole }) => {
    if (url && whole && !over()) rough(url);
  });
  const drawn = await draw(f, p, level.zoom, land, uncut, stale, AT_ONCE, first);
  // a rough picture that comes later than this is not wanted, unless this one has holes
  done = drawn.whole;
  if (drawn.url && drawn.whole) {
    keepNewest(memory, key, drawn.url, HILLS);
    api.saveGround(key, drawn.url).catch(() => {});
  }
  return drawn;
}

/** The levels a zoom out from this one comes to next. */
export const widerThan = (level: Level) => HILL_LEVELS.filter((l) => l.halfHKm > level.halfHKm).slice(0, AHEAD);

/** Makes a zoom out from the view find a picture: the saved hills of the next levels, else rough ones. Call it when the
 * view has its own hills. One at a time, and what does not come is left to `loadHills`. `ready` gets each picture found. */
export async function readyWider(b: Box, level: Level, palette: Palette, land: Land, stale: () => boolean, ready: (p: Picture) => void) {
  for (const next of widerThan(level)) {
    const { frame } = hillsFor(b, [next]);
    const p = coloursAt(palette, next);
    const key = keyOf(frame, p, false);
    const have = memory.get(key);
    const rough = have ? null : roughNow(b, next, p);
    if (have || rough) {
      ready(have ? { url: have, frame } : rough!);
      continue;
    }
    const kept = await api.ground(key).catch(() => null);
    if (stale()) return;
    if (kept) {
      keepNewest(memory, key, kept, HILLS);
      ready({ url: kept, frame });
      continue;
    }
    const { url, whole } = await draw(frame, p, next.zoom - ROUGH_OUT, land, false, stale);
    if (stale()) return;
    if (!url || !whole) continue;
    keepNewest(roughs, key, { url, frame, colours: coloursOf(p) }, ROUGHS);
    ready({ url, frame });
  }
}
