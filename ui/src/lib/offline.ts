// "Ready for offline" in Settings: what a trip needs, saved in one go (issue "Graceful degradation" (#145), option 2).
// The engine fetches it (`offline.rs`); which hill tiles is worked out here, by the same code that draws the hills.
import type { OfflineState } from './api';
import { HILL_LEVELS, hillsFor } from './ground';
import { fromKm, tilesFor, type Site } from './terrain';

export type Tile = [z: number, x: number, y: number];

/** The maps open round the place; this share of a picture's half size each way is for moving them a little. */
const MOVED = 0.5;
/** Tiles get smaller towards the poles, so the same maps take more of them: past this, the edges are left out. */
export const MOST = 1500;

/** The tiles the maps ask for round a place, at each closeness: those of the maps as they open first, then the edges. */
export function hillTiles(at: Site): Tile[] {
  const out = new Map<string, Tile>();
  const moves = [0, -MOVED, MOVED].flatMap((dx) => [0, -MOVED, MOVED].map((dy) => [dx, dy]));
  for (const [dx, dy] of moves)
    for (const level of HILL_LEVELS) {
      const n = 2 ** level.zoom;
      const [lon, lat] = fromKm(at, dx * level.halfHKm * 2, dy * level.halfHKm);
      const { frame } = hillsFor({ west: lon, east: lon, north: lat, south: lat }, [level]);
      for (const { x, y } of tilesFor(frame, level.zoom)) {
        if (y < 0 || y >= n) continue;
        const t: Tile = [level.zoom, ((x % n) + n) % n, y];
        out.set(t.join('/'), t);
      }
    }
  return [...out.values()].slice(0, MOST);
}

const list = (l: string[]) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : (l[0] ?? ''));

/** "Getting hills (40%), aircraft and repeaters"; empty when nothing runs. */
export function doingWords(s: OfflineState): string {
  if (!s.getting.length) return '';
  return `Getting ${list(s.getting.map((p) => (p === 'hills' && s.tiles ? `hills (${Math.floor((100 * s.tiles_done) / s.tiles)}%)` : p)))}`;
}

/** What the row says while nothing runs. `place`: the location now, as the user wrote it. */
export function savedWords(s: OfflineState | null, place: string): string {
  const saved = s?.saved;
  if (!saved) return place ? `Hills near ${place}, repeaters, ports, aircraft and ship names` : 'Repeaters, ports, aircraft and ship names. Set a location to add hills.';
  if (saved.missing.length) return `Did not come: ${list(saved.missing)}. Update tries again.`;
  if (saved.place !== place) return saved.place ? `Hills are for ${saved.place}. Update gets them for ${place || 'no place'}.` : `No hills yet. Update gets them for ${place}.`;
  const day = new Date(saved.at * 1000).toLocaleDateString([], { month: 'short', day: 'numeric' });
  return `Ready${place ? ` for ${place}` : ''}. Saved ${day}.`;
}

const TILE_MB = 0.08;
/** The lists, compressed (2026-12-28). */
const LISTS_MB = 13;
/** "80 MB": rounded, as the tiles differ. */
export const sizeWords = (tiles: number) => `${Math.max(1, Math.round((tiles * TILE_MB + LISTS_MB) / 10)) * 10} MB`;
