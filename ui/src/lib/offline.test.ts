import { describe, expect, it } from 'vitest';
import type { OfflineState } from './api';
import { HILL_LEVELS, hillsFor } from './ground';
import { doingWords, hillTiles, MOST, savedWords, sizeWords } from './offline';
import { tilesFor, viewBox } from './terrain';

const state = (s: Partial<OfflineState>): OfflineState => ({ getting: [], tiles: 0, tiles_done: 0, saved: null, ...s });

describe('hillTiles', () => {
  it('has every tile a map round the place asks for, moved a little too, also over the date line', () => {
    for (const at of [{ lat: 39.74, lon: -105 }, { lat: 25.8, lon: -80.2 }, { lat: 47.6, lon: -122.3 }, { lat: -17, lon: 179.9 }]) {
      const have = new Set(hillTiles(at).map((t) => t.join('/')));
      for (const halfKm of [5, 10, 20, 45, 90, 180, 380, 780])
        for (const [x, y] of [[0, 0], [0.2, 0.1], [-0.2, -0.2]]) {
          const { frame, level } = hillsFor(viewBox(at, { x: x * halfKm, y: y * halfKm, halfKm }, halfKm * 1.4), HILL_LEVELS);
          const n = 2 ** level.zoom;
          for (const t of tilesFor(frame, level.zoom)) expect(have).toContain([level.zoom, ((t.x % n) + n) % n, t.y].join('/'));
        }
    }
  });
  it('stays under what the engine takes', () => {
    for (const lat of [0, 40, 60, 71]) expect(hillTiles({ lat, lon: 10 }).length).toBeLessThanOrEqual(MOST);
    // in the north the maps as they open still have theirs
    const have = new Set(hillTiles({ lat: 65, lon: -147.7 }).map((t) => t.join('/')));
    for (const level of HILL_LEVELS) {
      const { frame } = hillsFor({ west: -147.7, east: -147.7, north: 65, south: 65 }, [level]);
      for (const t of tilesFor(frame, level.zoom)) expect(have).toContain([level.zoom, (t.x + 2 ** level.zoom) % 2 ** level.zoom, t.y].join('/'));
    }
  });
});

describe('the row', () => {
  it('says what is on its way', () => {
    expect(doingWords(state({ getting: ['hills', 'aircraft', 'repeaters'], tiles: 853, tiles_done: 345 }))).toBe('Getting hills (40%), aircraft and repeaters');
    expect(doingWords(state({ getting: ['repeaters'] }))).toBe('Getting repeaters');
    expect(doingWords(state({}))).toBe('');
  });
  it('says what is saved, and what is not', () => {
    const saved = { at: 1798459200, place: '80202', missing: [] as string[] };
    expect(savedWords(null, '80202')).toContain('Hills near 80202');
    expect(savedWords(null, '')).toContain('Set a location');
    expect(savedWords(state({ saved }), '80202')).toMatch(/^Ready for 80202\. Saved Dec/);
    expect(savedWords(state({ saved }), '33101')).toBe('Hills are for 80202. Update gets them for 33101.');
    expect(savedWords(state({ saved: { ...saved, missing: ['hills', 'repeaters'] } }), '80202')).toBe('Did not come: hills and repeaters. Update tries again.');
  });
  it('gives a round size', () => {
    expect([sizeWords(853), sizeWords(0)]).toEqual(['80 MB', '10 MB']);
  });
});
