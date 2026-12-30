// Where each ship has been, for the foam behind it on the map (#147).
import type { Ship, TrackPoint } from './api';
import { bubbles, lengths, type Bubbles } from './foam';
import { kmBetween } from './repeaters';
import { MIN_MOVING_KN } from './ships';
import { KM_PER_NM } from './units.svelte';

/** Places older than this are dropped. */
export const WAKE_MS = 30 * 60 * 1000;
/** A new place goes on a wake only this far from the last, km. */
const STEP_KM = 0.05;
/** Between two places farther apart than this the ship was not heard: a straight line there could cross land. */
const GAP_KM = 4;
/** Old places are looked for this often. */
const TICK_MS = 60 * 1000;

export type Wakes = Record<string, TrackPoint[]>;

export const isUnderWay = (s: Pick<Ship, 'speed'>) => s.speed !== null && s.speed >= MIN_MOVING_KN;

/** `wakes` with each moving ship's place added and old wakes dropped; the same object when nothing changed. */
export function extendWakes(wakes: Wakes, ships: Ship[], nowMs: number): Wakes {
  const out = { ...wakes };
  let changed = false;
  for (const s of ships) {
    // at its berth a ship's position wanders by metres: no wake
    if (s.lat === null || s.lon === null || !isUnderWay(s)) continue;
    const old = out[s.mmsi] ?? [];
    const last = old[old.length - 1];
    if (nowMs - s.pos_ms > WAKE_MS || (last && (s.pos_ms <= last.t || kmBetween({ lat: last.la, lon: last.lo }, { lat: s.lat, lon: s.lon }) < STEP_KM))) continue;
    out[s.mmsi] = [...old.filter((p) => nowMs - p.t <= WAKE_MS), { t: s.pos_ms, la: s.lat, lo: s.lon }];
    changed = true;
  }
  for (const [mmsi, pts] of Object.entries(out)) {
    if (nowMs - pts[pts.length - 1].t <= WAKE_MS) continue;
    delete out[mmsi];
    changed = true;
  }
  return changed ? out : wakes;
}

/** What the log kept, before what was heard since. */
export function joinWakes(log: Wakes, live: Wakes): Wakes {
  const out = { ...live };
  for (const [mmsi, pts] of Object.entries(log)) {
    const first = live[mmsi]?.[0]?.t ?? Infinity;
    const before = pts.filter((p) => p.t < first);
    if (before.length) out[mmsi] = [...before, ...(live[mmsi] ?? [])];
  }
  return out;
}

type Place = { x: number; y: number };
/** The path back from a ship's stern, as far as it was heard without a gap. `spot` places a point on the map, km. */
export function wakePath(pts: TrackPoint[], ship: Place, stern: Place, spot: (lon: number, lat: number) => Place, nowMs: number): Place[] {
  const path = [stern];
  const clear = Math.hypot(stern.x - ship.x, stern.y - ship.y);
  let was = ship;
  for (let i = pts.length - 1; i >= 0 && nowMs - pts[i].t < WAKE_MS; i--) {
    const p = spot(pts[i].lo, pts[i].la);
    // still under the hull
    if (path.length === 1 && Math.hypot(p.x - ship.x, p.y - ship.y) <= clear) continue;
    if (Math.hypot(p.x - was.x, p.y - was.y) > GAP_KM) break;
    path.push(p);
    was = p;
  }
  return path;
}

/** A moving ship heard only just now: the path this long back is taken from its course and speed. */
const GUESS_MS = 3 * 60 * 1000;
/** At this speed the bubbles reach farthest, knots. */
const FAST_KN = 20;

/** The bubbles behind a moving ship, and how long they reach, km. */
export type Wake = Bubbles & { long: number };

export interface Wash {
  /** place of the ship and of its stern on the map, km */
  ship: Place;
  stern: Place;
  /** the way it goes on the map, degrees clockwise of up, and its speed in knots; null when it is still or no longer heard */
  going: { dir: number; speed: number } | null;
  /** the hull as drawn, px */
  size: { long: number; wide: number };
}

/** The path back from the stern that the bubbles lie on: what was heard, then what course and speed say. */
export function backPath(path: Place[], w: Wash, long: number): Place[] {
  if (!w.going) return path;
  const have = lengths(path)[path.length - 1];
  // far out the hull is drawn many times its size, and so are its bubbles: without it a moving ship looks moored
  const more = Math.min(long, Math.max(long / 2, (w.going.speed * KM_PER_NM * GUESS_MS) / 3600_000)) - have;
  if (more <= 0) return path;
  const last = path[path.length - 1];
  const a = (w.going.dir * Math.PI) / 180;
  // on from the last place heard, the way the path went there
  const [dx, dy] = have > 0 ? [(last.x - path[0].x) / Math.hypot(last.x - path[0].x, last.y - path[0].y) || 0, (last.y - path[0].y) / Math.hypot(last.x - path[0].x, last.y - path[0].y) || 0] : [-Math.sin(a), Math.cos(a)];
  return [...path, { x: last.x + dx * more, y: last.y + dy * more }];
}

const NONE: TrackPoint[] = [];
const memo = new Map<number, { pts: TrackPoint[]; key: string; wake: Wake | null }>();
/** What lies behind one ship, kept until something about it changes: every status asks for all of them. Null for one that is still. */
export function wakeOf(mmsi: number, pts: TrackPoint[] = NONE, w: Wash, spot: (lon: number, lat: number) => Place, nowMs: number, kmPerPx: number, frame: string): Wake | null {
  const { ship, stern, going, size } = w;
  if (!going) return null;
  // a hull at its true size stays the same in km while the map zooms, and so do its bubbles
  const [longKm, wideKm] = [size.long * kmPerPx, size.wide * kmPerPx];
  const key = [frame, ship.x, ship.y, stern.x.toFixed(4), stern.y.toFixed(4), going.dir, going.speed, longKm.toPrecision(3), wideKm.toPrecision(3), Math.floor(nowMs / TICK_MS)].join();
  const old = memo.get(mmsi);
  if (old?.pts === pts && old.key === key) return old.wake;
  const want = longKm * (1.4 + 2.4 * Math.min(1, going.speed / FAST_KN));
  const path = backPath(wakePath(pts, ship, stern, spot, nowMs), w, want);
  const long = Math.min(want, lengths(path)[path.length - 1]);
  const b = bubbles(path, long, wideKm);
  const wake = b && { ...b, long };
  if (memo.size > 500) memo.clear();
  memo.set(mmsi, { pts, key, wake });
  return wake;
}
