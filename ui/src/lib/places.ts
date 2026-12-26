// Names on the Ships map: seas, nations and islands (issue "Ships map: name the seas, nations and islands" (#110)).
// `places.json` is written by `ui/scripts/places.py`. Which names a view can carry is worked out in steps of the view
// (`viewStep`), so a moving ship does not search the lists or move a sea's name; where they fit is worked out each time.
import { turned } from './ships';
import { fromKm, toKm, type Site } from './terrain';

type Ring = [number, number][];
export interface Places {
  seas: { name: string; zoom: number; rings: Ring[] }[];
  /** name, longitude, latitude, the web map zoom it starts at */
  nations: [string, number, number, number][];
  /** name, longitude, latitude, the square root of its area in km; biggest first */
  islands: [string, number, number, number][];
}
export type Kind = 'sea' | 'nation' | 'island';
export interface Spot {
  kind: Kind;
  name: string;
  /** where it may stand, best first: an island and a nation have one place, a sea several */
  at: { lon: number; lat: number }[];
  /** an island's size, km */
  size: number;
}
/** What the map shows: its middle, km from there to the top, and the direction at the top. */
export interface Shown extends Site {
  halfKm: number;
  aspect: number;
  up: number;
}

export const NAME_PX: Record<Kind, number> = { sea: 14, nation: 14, island: 11 };
/** letter width and extra space between letters, in shares of the size */
const CHAR = 0.58;
export const SPACED: Record<Kind, number> = { sea: 0.08, nation: 0.03, island: 0 };
/** an island smaller than this on screen has no name yet */
export const ISLAND_LEAST_PX = 8;
/** an island this big carries its name on itself */
const ISLAND_HOLDS_PX = 70;
const SEA_SPOTS = 6;
const GRID = 14;
const GAP_PX = 6;
/** how far beside its place a name is tried when nearer spots are not clear, px */
const GAPS_PX = [GAP_PX, 14, 24, 36];
/** a sea's name moves up or down this many times its own height, to get off a line */
const SLIDES = [1, 2, 3];
/** clear space between a name and a coast or a line: beside it, and over and under it, px */
const CLEAR_PX = [2, 1];

/** a longer name of a nation or an island goes on more lines */
const LINE_CHARS = 16;
/** from one line of a name to the next, in shares of the size */
export const LINE = 1.1;

export const nameWidth = (kind: Kind, name: string) => name.length * NAME_PX[kind] * (CHAR + SPACED[kind]);
const split = new Map<string, string[]>();
/** The lines a name is written on, as even as its words allow. A sea has room for one line. */
export function nameLines(kind: Kind, name: string): string[] {
  if (kind === 'sea' || name.length <= LINE_CHARS) return [name];
  let lines = split.get(name);
  if (!lines) {
    const words = name.split(' ');
    lines = even(words, Math.min(words.length, Math.ceil(name.length / LINE_CHARS)));
    split.set(name, lines);
  }
  return lines;
}
/** The words on `n` lines with the longest line as short as it can be. */
function even(words: string[], n: number): string[] {
  if (n <= 1) return [words.join(' ')];
  let best: string[] = [];
  let least = Infinity;
  for (let i = 1; i <= words.length - n + 1; i++) {
    const lines = [words.slice(0, i).join(' '), ...even(words.slice(i), n - 1)];
    const longest = Math.max(...lines.map((l) => l.length));
    if (longest < least) [best, least] = [lines, longest];
  }
  return best;
}
/** The web map zoom that shows as much: Natural Earth says from which one a name belongs. */
export const webZoom = (kmPerPx: number, lat: number) => Math.log2((156.543 * Math.cos((lat * Math.PI) / 180)) / kmPerPx);

/** The view moved to the nearest of a few steps, so that what is worked out from it holds while a ship creeps along. */
export function viewStep(v: Shown): Shown {
  const halfKm = 2 ** (Math.round(Math.log2(v.halfKm) * 4) / 4);
  const lat = (halfKm / 8 / 111.32) || 1;
  const row = Math.round(v.lat / lat);
  const lon = lat / Math.max(0.05, Math.cos((row * lat * Math.PI) / 180));
  return { lat: row * lat, lon: Math.round(v.lon / lon) * lon, halfKm, aspect: Math.round(v.aspect * 10) / 10, up: Math.round(v.up / 10) * 10 };
}

function inside(rings: Ring[], x: number, y: number): boolean {
  let k = false;
  for (const r of rings)
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [ax, ay] = r[j];
      const [bx, by] = r[i];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) k = !k;
    }
  return k;
}

type Box = [number, number, number, number];
const boxes = new WeakMap<Ring, Box>();
function boxOf(r: Ring): Box {
  let b = boxes.get(r);
  if (!b) {
    b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of r) b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)];
    boxes.set(r, b);
  }
  return b;
}
const wrap = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;

/** A piece of a coast or of a named line, from one end to the other. */
export type Edge = [x0: number, y0: number, x1: number, y1: number];
/** Whether an edge goes through a box. */
export type Crossed = (b: Box) => boolean;
const NEVER: Crossed = () => false;

/** The coast in and round a view, in degrees, no finer than a pixel. For a whole `viewStep`, so it reaches past the view's edges. */
export function coastIn(land: Ring[], v: Shown, kmPerPx: number): Edge[] {
  const reach = Math.hypot(v.halfKm * v.aspect, v.halfKm) * 1.25;
  const north = reach / 111;
  const east = north / Math.max(0.05, Math.cos((v.lat * Math.PI) / 180));
  const least = kmPerPx / 111;
  const squeeze = north / east;
  const out: Edge[] = [];
  for (const r of land) {
    const b = boxOf(r);
    if (b[3] < v.lat - north || b[1] > v.lat + north) continue;
    for (const turn of [-360, 0, 360]) {
      if (b[2] + turn < v.lon - east || b[0] + turn > v.lon + east) continue;
      let [x, y] = r[0];
      for (let i = 1; i < r.length; i++) {
        const [nx, ny] = r[i];
        if (i < r.length - 1 && Math.abs(nx - x) * squeeze < least && Math.abs(ny - y) < least) continue;
        const [x0, x1] = [x + turn, nx + turn];
        if (Math.max(x0, x1) > v.lon - east && Math.min(x0, x1) < v.lon + east && Math.max(y, ny) > v.lat - north && Math.min(y, ny) < v.lat + north) out.push([x0, y, x1, ny]);
        [x, y] = [nx, ny];
      }
    }
  }
  return out;
}

/** The piece of an edge inside a box as shares of its length, or null. */
export function clip([x0, y0, x1, y1]: Edge, b: Box): [number, number] | null {
  let t0 = 0;
  let t1 = 1;
  for (let side = 0; side < 4; side++) {
    const p = side === 0 ? x0 - x1 : side === 1 ? x1 - x0 : side === 2 ? y0 - y1 : y1 - y0;
    const q = side === 0 ? x0 - b[0] : side === 1 ? b[2] - x0 : side === 2 ? y0 - b[1] : b[3] - y0;
    if (!p) {
      if (q < 0) return null;
    } else if (p < 0) t0 = Math.max(t0, q / p);
    else t1 = Math.min(t1, q / p);
  }
  return t0 < t1 ? [t0, t1] : null;
}

const CELL_PX = 32;
/** Finds the edges through a box without a look at each one: they are sorted into squares of the view. */
export function crossings(edges: Edge[], view: Box, kmPerPx: number): Crossed {
  if (!edges.length) return NEVER;
  const cell = CELL_PX * kmPerPx;
  const wide = Math.ceil((view[2] - view[0]) / cell) + 1;
  const tall = Math.ceil((view[3] - view[1]) / cell) + 1;
  const cells = new Map<number, Edge[]>();
  const col = (x: number) => Math.max(0, Math.min(wide - 1, Math.floor((x - view[0]) / cell)));
  const row = (y: number) => Math.max(0, Math.min(tall - 1, Math.floor((y - view[1]) / cell)));
  for (const e of edges) {
    const [x0, y0, x1, y1] = e;
    const [l, r, t, b] = [Math.min(x0, x1), Math.max(x0, x1), Math.min(y0, y1), Math.max(y0, y1)];
    if (r < view[0] || l > view[2] || b < view[1] || t > view[3]) continue;
    for (let j = row(t); j <= row(b); j++)
      for (let i = col(l); i <= col(r); i++) {
        const list = cells.get(j * wide + i);
        if (list) list.push(e);
        else cells.set(j * wide + i, [e]);
      }
  }
  return (b) => {
    for (let j = row(b[1]); j <= row(b[3]); j++)
      for (let i = col(b[0]); i <= col(b[2]); i++) if (cells.get(j * wide + i)?.some((e) => clip(e, b))) return true;
    return false;
  };
}

/** The names this view can carry. `land` is the drawn coast: a sea's name stands where the most open water is round it. */
export function namesIn(p: Places, land: Ring[], v: Shown, kmPerPx: number, seas = true): Spot[] {
  const zoom = webZoom(kmPerPx, v.lat);
  const halfW = v.halfKm * v.aspect;
  const reach = Math.hypot(halfW, v.halfKm) * 1.1;
  /** km on the turned map from its middle; the shorter way round the world */
  const spot = (lon: number, lat: number) => {
    const [x, y] = toKm(v, v.lon + wrap(lon - v.lon), lat);
    return turned({ x, y }, v.up);
  };
  const near = ([, lon, lat]: [string, number, number, number]) => {
    const [x, y] = toKm(v, v.lon + wrap(lon - v.lon), lat);
    return Math.abs(x) < reach && Math.abs(y) < reach;
  };
  const out: Spot[] = p.nations.filter((n) => n[3] <= zoom && near(n)).map(([name, lon, lat]) => ({ kind: 'nation', name, at: [{ lon, lat }], size: 0 }));

  if (seas) {
    const coast: { x: number; y: number }[] = [];
    const [w, n] = fromKm(v, -reach, -reach);
    const [e, s] = fromKm(v, reach, reach);
    for (const r of land) {
      const b = boxOf(r);
      if (b[3] < s || b[1] > n || ![-360, 0, 360].some((t) => b[2] + t >= w && b[0] + t <= e)) continue;
      for (const [lon, lat] of r) {
        const q = spot(lon, lat);
        if (Math.abs(q.x) < halfW * 1.1 && Math.abs(q.y) < v.halfKm * 1.1) coast.push(q);
      }
    }
    const shown = p.seas.filter((sea) => sea.zoom <= zoom);
    const open = new Map<string, { x: number; y: number; lon: number; lat: number; room: number }[]>();
    for (let i = 1; i < GRID; i++)
      for (let j = 1; j < GRID; j++) {
        const at = { x: halfW * ((2 * i) / GRID - 1), y: v.halfKm * ((2 * j) / GRID - 1) };
        const flat = turned(at, -v.up);
        const [far, lat] = fromKm(v, flat.x, flat.y);
        const lon = wrap(far);
        const sea = shown.find((q) => q.rings.some((r) => { const b = boxOf(r); return lon >= b[0] && lon <= b[2] && lat >= b[1] && lat <= b[3]; }) && inside(q.rings, lon, lat));
        if (!sea) continue;
        const halfName = (nameWidth('sea', sea.name) / 2 + GAP_PX) * kmPerPx;
        const halfTall = (NAME_PX.sea / 2 + GAP_PX) * kmPerPx;
        let room = Math.min((halfW - Math.abs(at.x)) / halfName, (v.halfKm - Math.abs(at.y)) / halfTall);
        for (const c of coast) {
          if (room < 1) break;
          room = Math.min(room, Math.max(Math.abs(c.x - at.x) / halfName, Math.abs(c.y - at.y) / halfTall));
        }
        if (room < 1) continue;
        const list = open.get(sea.name) ?? [];
        list.push({ ...at, lon, lat, room });
        open.set(sea.name, list);
      }
    // the widest seas first: `zoom` grows as they get smaller
    for (const sea of shown) {
      const list = open.get(sea.name);
      if (!list) continue;
      open.delete(sea.name);
      out.push({ kind: 'sea', name: sea.name, at: list.sort((a, b) => b.room - a.room).slice(0, SEA_SPOTS).map(({ lon, lat }) => ({ lon, lat })), size: 0 });
    }
  }

  for (const i of p.islands) {
    // the list is by size
    if (i[3] < ISLAND_LEAST_PX * kmPerPx) break;
    if (near(i)) out.push({ kind: 'island', name: i[0], at: [{ lon: i[1], lat: i[2] }], size: i[3] });
  }
  return out;
}

export interface Placed {
  kind: Kind;
  name: string;
  lines: string[];
  /** the middle of the text and the baseline of its first line, km on the map */
  x: number;
  y: number;
}
/** A box on the map in km that names keep clear of: left, top, right, bottom. */
export type Taken = Box;

/** `--map-gap` and a little more: from the map's edge to the inner side of what stands in its corner, less its own size, px */
const CORNER_PX = 12;
/** The room of what lies over a right-hand corner of the map: the buttons, or the credit. */
export function cornerBox(view: Box, at: 'top' | 'bottom', widthPx: number, heightPx: number, kmPerPx: number): Taken {
  const [w, h] = [(widthPx + CORNER_PX) * kmPerPx, (heightPx + CORNER_PX) * kmPerPx];
  return at === 'top' ? [view[2] - w, view[1], view[2], view[1] + h] : [view[2] - w, view[3] - h, view[2], view[3]];
}

/** Where each name fits, in the order given: clear of `taken`, of each other and of the coasts and lines that `crossed` knows,
 * and whole inside `view`. A name with no clear place is left out until the map is closer (owner, 2026-12-25). */
export function placeNames(names: Spot[], spot: (lon: number, lat: number) => { x: number; y: number }, taken: Taken[], view: Box, kmPerPx: number, crossed: Crossed = NEVER): Placed[] {
  const all = [...taken];
  const out: Placed[] = [];
  for (const n of names) {
    const lines = nameLines(n.kind, n.name);
    const w = (Math.max(...lines.map((l) => nameWidth(n.kind, l))) / 2) * kmPerPx;
    const more = (lines.length - 1) * LINE;
    const h = (NAME_PX[n.kind] / 2) * (1.15 + more) * kmPerPx;
    const tries: [number, number][] = [];
    if (n.kind !== 'island' || n.size > ISLAND_HOLDS_PX * kmPerPx) tries.push([0, 0]);
    if (n.kind === 'sea') for (const k of SLIDES) tries.push([0, k * (h + GAP_PX * kmPerPx)], [0, -k * (h + GAP_PX * kmPerPx)]);
    else
      for (const px of GAPS_PX) {
        const [dx, dy] = [w + px * kmPerPx, h + px * kmPerPx];
        tries.push([dx, 0], [-dx, 0], [0, dy], [0, -dy], [dx, dy], [-dx, dy], [dx, -dy], [-dx, -dy]);
      }
    const [cx, cy] = CLEAR_PX.map((px) => px * kmPerPx);
    place: for (const a of n.at) {
      const p = spot(a.lon, a.lat);
      for (const [dx, dy] of tries) {
        const x = p.x + dx;
        const y = p.y + dy;
        const b: Box = [x - w, y - h, x + w, y + h];
        if (b[0] < view[0] || b[1] < view[1] || b[2] > view[2] || b[3] > view[3]) continue;
        if (all.some((t) => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1])) continue;
        if (crossed([b[0] - cx, b[1] - cy, b[2] + cx, b[3] + cy])) continue;
        all.push(b);
        out.push({ kind: n.kind, name: n.name, lines, x, y: y + NAME_PX[n.kind] * (0.35 - more / 2) * kmPerPx });
        break place;
      }
    }
  }
  return out;
}
