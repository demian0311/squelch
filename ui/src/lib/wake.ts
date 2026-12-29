// Where each ship has been, for the foam behind it on the map (#147).
import type { Ship, TrackPoint } from './api';
import { lengths, paleWater, whiteWater } from './foam';
import { plumeScale, type Mark, type Run, type Shape } from './plume';
import { kmBetween } from './repeaters';
import { KM_PER_NM, MIN_MOVING_KN } from './ships';

/** A wake is gone after this long. A real one is gone sooner, but would not show where the ship was. */
export const WAKE_MS = 30 * 60 * 1000;
/** A new place goes on a wake only this far from the last, km. */
const STEP_KM = 0.05;
/** Between two places farther apart than this the ship was not heard: a straight line there could cross land. */
const GAP_KM = 4;
/** A wake fades this often. */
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
/** The path back from a ship's stern, in stretches it was heard on. `spot` places a point on the map, km. */
export function wakeRuns(pts: TrackPoint[], ship: Place, stern: Place, spot: (lon: number, lat: number) => Place, nowMs: number): Run[] {
  const runs: Run[] = [];
  const clear = Math.hypot(stern.x - ship.x, stern.y - ship.y);
  let open: Mark[] = [{ ...stern, age: 0, color: 'var(--map-foam)' }];
  let was = ship;
  for (let i = pts.length - 1; i >= 0; i--) {
    const age = Math.max(0, (nowMs - pts[i].t) / WAKE_MS);
    if (age >= 1) break;
    const p = spot(pts[i].lo, pts[i].la);
    // under the hull, which is see-through once its place is old
    if (!runs.length && open.length === 1 && Math.hypot(p.x - ship.x, p.y - ship.y) <= clear) continue;
    if (Math.hypot(p.x - was.x, p.y - was.y) > GAP_KM) {
      runs.push(open);
      open = [];
    }
    open.push({ ...p, age, color: 'var(--map-foam)' });
    was = p;
  }
  runs.push(open);
  return runs.filter((r) => r.length > 1);
}

/** A moving ship heard only just now: the path this long back is taken from its course and speed. */
const GUESS_MS = 3 * 60 * 1000;
/** At this speed the white water is at its longest, knots. */
const FAST_KN = 20;

export interface Wake {
  /** the pale water along all of its path */
  pale: Shape[];
  /** the white water behind a moving ship, and how long it is, km; null for one that is still or no longer heard */
  white: { paths: string[]; long: number } | null;
}

export interface Wash {
  /** place of the ship and of its stern on the map, km */
  ship: Place;
  stern: Place;
  /** the way it goes on the map, degrees clockwise of up, and its speed in knots; null when it is still or no longer heard */
  going: { dir: number; speed: number } | null;
  /** the hull as drawn, px */
  size: { long: number; wide: number };
}

/** The path back from the stern that the white water lies on: what was heard, then what course and speed say. */
export function whitePath(heard: Run | undefined, w: Wash, long: number): Place[] {
  const path: Place[] = heard?.length ? [...heard] : [w.stern];
  if (!w.going) return path;
  const have = lengths(path)[path.length - 1];
  // far out the hull is drawn many times its size, and so is its foam: without it a moving ship looks moored
  const more = Math.min(long, Math.max(long / 2, (w.going.speed * KM_PER_NM * GUESS_MS) / 3600_000)) - have;
  if (more <= 0) return path;
  const last = path[path.length - 1];
  const a = (w.going.dir * Math.PI) / 180;
  // on from the last place heard, the way the path went there
  const [dx, dy] = have > 0 ? [(last.x - path[0].x) / Math.hypot(last.x - path[0].x, last.y - path[0].y) || 0, (last.y - path[0].y) / Math.hypot(last.x - path[0].x, last.y - path[0].y) || 0] : [-Math.sin(a), Math.cos(a)];
  return [...path, { x: last.x + dx * more, y: last.y + dy * more }];
}

const NONE: TrackPoint[] = [];
const memo = new Map<number, { pts: TrackPoint[]; key: string; wake: Wake }>();
/** What lies behind one ship, kept until something about it changes: every status asks for all of them. */
export function wakeOf(mmsi: number, pts: TrackPoint[] = NONE, w: Wash, spot: (lon: number, lat: number) => Place, nowMs: number, kmPerPx: number, frame: string): Wake {
  const k = plumeScale(kmPerPx);
  const { ship, stern, going, size } = w;
  const key = [frame, ship.x, ship.y, stern.x, stern.y, going?.dir, going?.speed, k, Math.round(size.wide), Math.round(size.long), Math.floor(nowMs / TICK_MS)].join();
  const old = memo.get(mmsi);
  if (old?.pts === pts && old.key === key) return old.wake;
  const runs = wakeRuns(pts, ship, stern, spot, nowMs);
  const wake: Wake = { pale: runs.flatMap((r) => paleWater(r, k, size.wide)), white: null };
  if (going) {
    const want = size.long * kmPerPx * (1 + 1.6 * Math.min(1, going.speed / FAST_KN));
    // the first stretch only when it starts at this stern
    const path = whitePath(runs.find((r) => r[0].x === stern.x && r[0].y === stern.y), w, want);
    const long = Math.min(want, lengths(path)[path.length - 1]);
    const paths = whiteWater(path, long, size.wide * kmPerPx, size.long);
    if (paths.length) wake.white = { paths, long };
  }
  if (memo.size > 500) memo.clear();
  memo.set(mmsi, { pts, key, wake });
  return wake;
}
