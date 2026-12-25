// Where the radio is when the saved location is wrong, on a trip: from your ship, else from the planes heard (#97).
// Rough, but good for the space station: it covers 100 km of ground in 13 seconds.
import { nearSite } from './adsb';
import type { Aircraft, Ship } from './api';
import { PLACE_MS, shipPlace } from './ships';
import type { Site } from './terrain';

export interface Whereabouts {
  from: 'ship' | 'planes';
  lat: number;
  lon: number;
  /** when the ship or the planes were there */
  ms: number;
  speed: number | null;
  course: number | null;
  /** the saved location this was heard against: a new one typed since wins */
  saved: string;
}

/** A place heard is better than a saved location far away for this long. */
export const HEARD_MS = 24 * 3600_000;

export const shipHeard = (s: Ship, saved: string): Whereabouts | null =>
  s.lat === null || s.lon === null ? null : { from: 'ship', lat: s.lat, lon: s.lon, ms: s.pos_ms, speed: s.speed, course: s.course ?? s.heading, saved };

/**
 * What the planes in the air say after `was`: their middle when the saved location is far from them all, null when it is
 * near one, `was` when they say nothing or your ship was heard lately.
 */
export function planesHeard(was: Whereabouts | null, list: Aircraft[], site: Site | null, saved: string, nowMs: number): Whereabouts | null {
  const up = list.filter((a) => a.lat !== null && a.lon !== null && !a.on_ground);
  if (!up.length || (was?.from === 'ship' && was.saved === saved && nowMs - was.ms < PLACE_MS)) return was;
  if (nearSite(up, site)) return null;
  // measured from one of them, so planes on both sides of the date line have their middle between them
  const zero = { lat: up[0].lat!, lon: up[0].lon! };
  const turn = (lon: number) => ((((lon - zero.lon + 180) % 360) + 360) % 360) - 180;
  const lat = up.reduce((s, a) => s + a.lat!, 0) / up.length;
  const lon = zero.lon + up.reduce((s, a) => s + turn(a.lon!), 0) / up.length;
  return { from: 'planes', lat, lon: ((((lon + 180) % 360) + 360) % 360) - 180, ms: nowMs, speed: null, course: null, saved };
}

/** Where the radio is now by what was heard, to a tenth of a degree; null when nothing was, or too long ago. */
export function heardPlace(h: Whereabouts | null, saved: string, nowMs: number): Site | null {
  if (!h || h.saved !== saved || nowMs - h.ms > HEARD_MS) return null;
  // a ship is moved on for as long as its course can be trusted, then stays there
  const at = shipPlace({ ...h, heading: h.course, pos_ms: h.ms }, Math.min(nowMs, h.ms + PLACE_MS)) ?? h;
  const tenth = (v: number) => Math.round(v * 10) / 10;
  return { lat: tenth(at.lat), lon: tenth(at.lon) };
}
