// The detailed ground of the Ships map: shoreline, piers and main roads, as SVG paths in boxes placed by latitude and
// longitude. Two sources give the same `Piece`: the ports Squelch carries (`harbours/`, written by
// `ui/scripts/harbours.py`, no network) and OpenFreeMap vector tiles that the app fetches once and keeps.
import index from './harbours/index.json';
import { mercator, TILE, type Site } from './terrain';

export interface Box {
  north: number;
  west: number;
  south: number;
  east: number;
}
/** Paths run 0..`units` from the box's north-west corner, y down. Water lies over land. */
export interface Piece extends Box {
  id: string;
  units: number;
  water: string;
  pier: string;
  road: string;
}

/** Tiles show up to this half-height: close ones as far as `CLOSE_HALF_KM`, then coarser ones; past it the world coastline is enough. */
export const DETAIL_HALF_KM = 16;
export const CLOSE_HALF_KM = 4;
export const tileZoom = (halfKm: number): number | null => (halfKm <= CLOSE_HALF_KM ? 14 : halfKm <= DETAIL_HALF_KM ? 12 : null);

export const overlaps = (a: Box, b: Box) => a.west < b.east && a.east > b.west && a.south < b.north && a.north > b.south;
export const within = (a: Box, b: Box) => a.west >= b.west && a.east <= b.east && a.south >= b.south && a.north <= b.north;
export const holds = (b: Box, p: Site) => p.lat <= b.north && p.lat >= b.south && p.lon >= b.west && p.lon <= b.east;

// ── the ports that come with the app ─────────────────────────────

export type Port = Box & { id: string; name: string };
export const PORTS: Port[] = index;
export const portsIn = (view: Box): Port[] => PORTS.filter((p) => overlaps(p, view));

const files = import.meta.glob<{ default: Omit<Piece, 'id'> }>(['./harbours/*.json', '!./harbours/index.json']);
export async function loadPort(id: string): Promise<Piece> {
  return { id, ...(await files[`./harbours/${id}.json`]()).default };
}

// ── tiles ─────────────────────────────

export interface TileAt {
  z: number;
  x: number;
  y: number;
}
export const tileId = (t: TileAt) => `${t.z}/${t.x}/${t.y}`;

export function tileBox({ z, x, y }: TileAt): Box {
  const n = 2 ** z;
  const lat = (row: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / n))) * 180) / Math.PI;
  return { north: lat(y), south: lat(y + 1), west: (x / n) * 360 - 180, east: ((x + 1) / n) * 360 - 180 };
}

/** The tiles in view that no carried port covers, middle first. */
export function tilesIn(view: Box, z: number, ports: Box[] = []): TileAt[] {
  const [x0, y0] = mercator(view.west, view.north, z).map((v) => v / TILE);
  const [x1, y1] = mercator(view.east, view.south, z).map((v) => v / TILE);
  const last = 2 ** z - 1;
  const out: TileAt[] = [];
  for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(last, Math.floor(x1)); x++)
    for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(last, Math.floor(y1)); y++) out.push({ z, x, y });
  const far = (t: TileAt) => Math.hypot(t.x + 0.5 - (x0 + x1) / 2, t.y + 0.5 - (y0 + y1) / 2);
  return out.filter((t) => !ports.some((p) => within(tileBox(t), p))).sort((a, b) => far(a) - far(b));
}

const ROADS = new Set(['motorway', 'trunk', 'primary', 'secondary']);
const utf8 = new TextDecoder();

/** Walks a protobuf message: the field number, and its number or bytes. */
function* fields(b: Uint8Array): Generator<[number, number | Uint8Array]> {
  let i = 0;
  const varint = () => {
    let r = 0;
    let m = 1;
    for (;;) {
      if (i >= b.length) throw new Error('cut short');
      const c = b[i++];
      r += (c & 127) * m;
      if (c < 128) return r;
      m *= 128;
    }
  };
  while (i < b.length) {
    const key = varint();
    const wire = key & 7;
    if (wire === 0) yield [Math.floor(key / 8), varint()];
    else {
      const n = wire === 2 ? varint() : wire === 5 ? 4 : 8;
      if (i + n > b.length) throw new Error('cut short');
      yield [Math.floor(key / 8), b.subarray(i, (i += n))];
    }
  }
}
function packed(b: Uint8Array): number[] {
  const out: number[] = [];
  let r = 0;
  let m = 1;
  for (const c of b) {
    r += (c & 127) * m;
    if (c < 128) {
      out.push(r);
      r = 0;
      m = 1;
    } else m *= 128;
  }
  return out;
}
const signed = (n: number) => (n % 2 ? -(n + 1) / 2 : n / 2);

/** A feature's geometry (Mapbox Vector Tile 2.1, section 4.3) as an SVG path. */
function pathOf(geometry: number[]): string {
  let d = '';
  let x = 0;
  let y = 0;
  for (let i = 0; i < geometry.length; ) {
    const cmd = geometry[i] & 7;
    const n = geometry[i++] >> 3;
    if (cmd === 7) {
      d += 'z';
      continue;
    }
    for (let k = 0; k < n; k++) {
      const dx = signed(geometry[i++]);
      const dy = signed(geometry[i++]);
      x += dx;
      y += dy;
      d += cmd === 1 ? `M${x} ${y}` : `l${dx} ${dy}`;
    }
  }
  return d;
}

/** The water, piers and main roads of an OpenMapTiles vector tile. Throws on bytes that are not one. */
export function decodeTile(data: Uint8Array): Pick<Piece, 'units' | 'water' | 'pier' | 'road'> {
  const out = { units: 4096, water: '', pier: '', road: '' };
  for (const [f, layer] of fields(data)) {
    if (f !== 3 || typeof layer === 'number') continue;
    let name = '';
    const keys: string[] = [];
    const values: string[] = [];
    const features: Uint8Array[] = [];
    let units = 4096;
    for (const [k, v] of fields(layer)) {
      if (typeof v === 'number') {
        if (k === 5) units = v;
      } else if (k === 1) name = utf8.decode(v);
      else if (k === 2) features.push(v);
      else if (k === 3) keys.push(utf8.decode(v));
      else if (k === 4) {
        const [t, s] = fields(v).next().value ?? [0, 0];
        values.push(t === 1 && typeof s !== 'number' ? utf8.decode(s) : '');
      }
    }
    if (name !== 'water' && name !== 'transportation') continue;
    out.units = units;
    const classKey = keys.indexOf('class');
    for (const feature of features) {
      let type = 0;
      let cls = '';
      let geometry: number[] = [];
      for (const [k, v] of fields(feature)) {
        if (k === 3) type = v as number;
        else if (k === 4) geometry = packed(v as Uint8Array);
        else if (k === 2) {
          const tags = packed(v as Uint8Array);
          for (let i = 0; i < tags.length; i += 2) if (tags[i] === classKey) cls = values[tags[i + 1]];
        }
      }
      if (name === 'water') {
        if (type === 3 && cls !== 'swimming_pool') out.water += pathOf(geometry);
      } else if (type === 3 && cls === 'pier') out.pier += pathOf(geometry);
      else if (type === 2 && ROADS.has(cls)) out.road += pathOf(geometry);
    }
  }
  return out;
}

export function tilePiece(t: TileAt, base64: string): Piece {
  return { id: tileId(t), ...tileBox(t), ...decodeTile(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))) };
}

// ── what is held, and the asking ─────────────────────────────

/** OpenFreeMap allows 4 requests at once. */
const AT_ONCE = 4;
export const RETRY_MS = 60_000;
/** Tiles held in the page; more are on disk. */
const KEEP = 200;

/** Fetches the pieces a view needs, and says when one came. A tile that could not be had is asked for again after `RETRY_MS`. */
export class Harbours {
  private held = new Map<string, Piece>();
  private busy = new Set<string>();
  private failed = new Map<string, number>();
  private queue: TileAt[] = [];
  private running = 0;
  constructor(
    private tile: (z: number, x: number, y: number) => Promise<string | null>,
    private onPiece: () => void,
    private port: (id: string) => Promise<Piece> = loadPort,
  ) {}

  /** Tiles first and ports last, so a port lies over them. */
  pieces(view: Box, halfKm: number): Piece[] {
    const z = tileZoom(halfKm);
    if (z === null) return [];
    const ports = portsIn(view);
    const ids = [...tilesIn(view, z, ports).map(tileId), ...ports.map((p) => p.id)];
    return ids.flatMap((id) => this.held.get(id) ?? []);
  }

  want(view: Box, halfKm: number, nowMs = Date.now()) {
    const z = tileZoom(halfKm);
    if (z === null) return;
    const ports = portsIn(view);
    for (const p of ports) {
      if (this.held.has(p.id) || this.busy.has(p.id)) continue;
      this.busy.add(p.id);
      this.port(p.id)
        .then((piece) => this.keep(piece), () => {})
        .finally(() => this.busy.delete(p.id));
    }
    // only what is in view now: what waited for an earlier view is dropped
    this.queue = tilesIn(view, z, ports).filter((t) => {
      const id = tileId(t);
      return !this.held.has(id) && !this.busy.has(id) && nowMs - (this.failed.get(id) ?? -Infinity) >= RETRY_MS;
    });
    this.next();
  }

  private next() {
    while (this.running < AT_ONCE && this.queue.length) {
      const t = this.queue.shift()!;
      const id = tileId(t);
      this.running++;
      this.busy.add(id);
      this.tile(t.z, t.x, t.y)
        .then((b) => {
          if (b === null) throw new Error('no tile');
          this.keep(tilePiece(t, b));
          this.failed.delete(id);
        })
        .catch(() => this.failed.set(id, Date.now()))
        .finally(() => {
          this.running--;
          this.busy.delete(id);
          this.next();
        });
    }
  }

  private keep(p: Piece) {
    this.held.set(p.id, p);
    if (this.held.size > KEEP) this.held.delete(this.held.keys().next().value!);
    this.onPiece();
  }
}
