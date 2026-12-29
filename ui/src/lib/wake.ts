// Where each ship has been, for the foam behind it on the map (#147).
import type { Ship, TrackPoint } from './api';
import { foam, plumeScale, type Mark, type Run, type Shape } from './plume';
import { kmBetween } from './repeaters';
import { MIN_MOVING_KN } from './ships';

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

const memo = new WeakMap<TrackPoint[], { key: string; shapes: Shape[] }>();
/** The foam behind one ship, kept until something about it changes: every status asks for all of them. */
export function wakeOf(pts: TrackPoint[], ship: Place, stern: Place, spot: (lon: number, lat: number) => Place, nowMs: number, kmPerPx: number, wide: number, frame: string): Shape[] {
  const k = plumeScale(kmPerPx);
  const key = [frame, ship.x, ship.y, stern.x, stern.y, k, Math.round(wide), Math.floor(nowMs / TICK_MS)].join();
  const old = memo.get(pts);
  if (old?.key === key) return old.shapes;
  const shapes = wakeRuns(pts, ship, stern, spot, nowMs).flatMap((r) => foam(r, k, wide));
  memo.set(pts, { key, shapes });
  return shapes;
}
