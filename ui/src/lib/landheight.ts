// How high the land under a plane is, from the elevation tiles that also shade the hills (`lib/ground.ts`): planes send
// their altitude above the sea, and a shadow shows the height above the land. Best effort: no tile, no height.
import { mercator, TILE, terrarium } from './terrain';

/** One tile is about 120 km wide at 40° north, a pixel about 500 m; the hills use the same ones, so they are often on the disk. */
export const ZOOM = 8;
const RETRY_MS = 60_000;
/** Tiles held in the page, 128 KB each. */
const KEEP = 64;
const FT = 3.28084;

/** A tile's heights in metres, row by row; the sea floor counts as 0. */
export type Grid = Int16Array;

async function read(url: string): Promise<Grid> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = c.height = TILE;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  const px = g.getImageData(0, 0, TILE, TILE).data;
  return Int16Array.from({ length: TILE * TILE }, (_, i) => Math.max(0, terrarium(px[i * 4], px[i * 4 + 1], px[i * 4 + 2])));
}

function pixel(lon: number, lat: number) {
  const [x, y] = mercator(lon, lat, ZOOM);
  const round = 2 ** ZOOM;
  // past the date line the tiles start again
  const tx = ((Math.floor(x / TILE) % round) + round) % round;
  const ty = Math.floor(y / TILE);
  return { id: `${tx}/${ty}`, tx, ty, at: Math.floor(y - ty * TILE) * TILE + Math.floor(x - Math.floor(x / TILE) * TILE) };
}

export class LandHeights {
  private held = new Map<string, Grid>();
  private failed = new Map<string, number>();
  private queue = new Map<string, { tx: number; ty: number }>();
  private running = false;
  constructor(
    private tile: (z: number, x: number, y: number) => Promise<string | null>,
    private onTile: () => void,
    private grid: (url: string) => Promise<Grid> = read,
  ) {}

  /** Fetches the tiles under these places, one at a time, so the hills and the feed go first. A miss is tried again after `RETRY_MS`. */
  want(places: [lon: number, lat: number][], nowMs = Date.now()) {
    this.queue.clear();
    for (const [lon, lat] of places) {
      const { id, tx, ty } = pixel(lon, lat);
      const kept = this.held.get(id);
      if (kept) {
        // asked for makes it the newest, so a tile in use is not the one dropped
        this.held.delete(id);
        this.held.set(id, kept);
      } else if (nowMs - (this.failed.get(id) ?? -Infinity) >= RETRY_MS) this.queue.set(id, { tx, ty });
    }
    if (!this.running) this.run();
  }

  private async run() {
    this.running = true;
    for (let next = this.queue.entries().next(); !next.done; next = this.queue.entries().next()) {
      const [id, { tx, ty }] = next.value;
      this.queue.delete(id);
      if (this.held.has(id)) continue;
      try {
        const url = await this.tile(ZOOM, tx, ty);
        if (!url) throw new Error('no tile');
        this.held.set(id, await this.grid(url));
        this.failed.delete(id);
        if (this.held.size > KEEP) this.held.delete(this.held.keys().next().value!);
        this.onTile();
      } catch {
        this.failed.set(id, Date.now());
      }
    }
    this.running = false;
  }

  /** The land's height there, feet above the sea; null while its tile is not here. */
  feet(lon: number, lat: number): number | null {
    const { id, at } = pixel(lon, lat);
    const g = this.held.get(id);
    return g ? g[at] * FT : null;
  }
}
