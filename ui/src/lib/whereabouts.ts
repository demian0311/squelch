// Where the radio is when the saved location is wrong, on a trip: from your ship, else from the planes heard (#97).
// The space station takes any place, since it covers 100 km of ground in 13 seconds; the rest needs one within `EXACT_KM`.
import { nearSite } from './adsb';
import type { Aircraft, Ship } from './api';
import { PLACE_MS, shipPlace, type Aboard } from './ships';
import { kmBetween } from './repeaters';
import type { Site } from './terrain';

export interface Whereabouts {
  from: 'ship' | 'planes';
  lat: number;
  lon: number;
  /** when the ship or the planes were there */
  ms: number;
  speed: number | null;
  course: number | null;
  /** the radio is no further than this from the place, km */
  reachKm: number;
  /** the saved location this was heard against: a new one typed since wins */
  saved: string;
}

/** A place heard is better than a saved location far away for this long. */
export const HEARD_MS = 24 * 3600_000;
/** A place this good is used for repeaters and stations too, not only for the space station. */
export const EXACT_KM = 150;
/** A ship whose signal stands out is about this near. */
const SHIP_KM = 20;
/** With the ship this near the saved location, the saved one stands. */
const HOME_KM = 100;
/** A place not heard again is this much less sure each hour: a cruise ship's speed. */
const DRIFT_KM_PER_H = 37;
/** Planes replace a place only when they say this much more, else the lists would follow every plane. */
const BETTER = 0.7;
/** One bad position must not move the radio across the country. */
const SURE_MESSAGES = 10;
const CEILING_FT = 45_000;
const ANTENNA_M = 10;

/** How far a plane at this height can be heard: the radio horizon, km. Unknown is as high as they fly. */
export const horizonKm = (ft: number | null) => 4.12 * (Math.sqrt(Math.max(0, ft ?? CEILING_FT) * 0.3048) + Math.sqrt(ANTENNA_M));

export function shipHeard(s: Ship, site: Site | null, saved: string): Whereabouts | null {
  if (s.lat === null || s.lon === null || (site && kmBetween(site, { lat: s.lat, lon: s.lon }) < HOME_KM)) return null;
  return { from: 'ship', lat: s.lat, lon: s.lon, ms: s.pos_ms, speed: s.speed, course: s.course ?? s.heading, reachKm: SHIP_KM, saved };
}

/** Where the planes' distances are measured from: your ship while its place is trusted, else the saved location, unless the
 * ship was last far from it. */
export function measuredFrom(aboard: Aboard | null, site: Site | null): Site | null {
  if (aboard?.trusted) return aboard.at;
  return aboard && site && kmBetween(site, aboard.at) >= HOME_KM ? null : site;
}

/** What the planes in the air say by themselves: the place of one low enough to be close by, else the middle of them all. */
function fromPlanes(up: Aircraft[], saved: string, ms: number): Whereabouts {
  const low = up.reduce((a, b) => (horizonKm(b.alt_ft) < horizonKm(a.alt_ft) ? b : a));
  const reachKm = Math.round(horizonKm(low.alt_ft));
  const rest = { from: 'planes' as const, ms, speed: null, course: null, reachKm, saved };
  if (reachKm <= EXACT_KM) return { ...rest, lat: low.lat!, lon: low.lon! };
  // measured from one of them, so planes on both sides of the date line have their middle between them
  const turn = (lon: number) => ((((lon - low.lon! + 180) % 360) + 360) % 360) - 180;
  const lon = low.lon! + up.reduce((s, a) => s + turn(a.lon!), 0) / up.length;
  return { ...rest, lat: up.reduce((s, a) => s + a.lat!, 0) / up.length, lon: ((((lon + 180) % 360) + 360) % 360) - 180 };
}

/** Where the radio is after hearing these planes; null when one is near the saved location, so that is right. */
export function planesHeard(was: Whereabouts | null, list: Aircraft[], site: Site | null, saved: string, nowMs: number): Whereabouts | null {
  const up = list.filter((a) => a.lat !== null && a.lon !== null && !a.on_ground && a.messages >= SURE_MESSAGES);
  if (!up.length) return was;
  const at = heardPlace(was, saved, nowMs);
  // a place far from every plane heard now is one we have left
  const old = was && at && nearSite(up, at) ? was : null;
  if (old?.from === 'ship' && nowMs - old.ms < PLACE_MS) return old;
  if (nearSite(up, site)) return null;
  const now = fromPlanes(up, saved, nowMs);
  return old && now.reachKm >= BETTER * (old.reachKm + (DRIFT_KM_PER_H * (nowMs - old.ms)) / 3600_000) ? old : now;
}

/** Where the radio is now by what was heard, to a tenth of a degree; null when nothing was, or too long ago. */
export function heardPlace(h: Whereabouts | null, saved: string, nowMs: number): Site | null {
  if (!h || h.saved !== saved || nowMs - h.ms > HEARD_MS) return null;
  // a ship is moved on for as long as its course can be trusted, then stays there
  const at = shipPlace({ ...h, heading: h.course, pos_ms: h.ms }, Math.min(nowMs, h.ms + PLACE_MS)) ?? h;
  const tenth = (v: number) => Math.round(v * 10) / 10;
  return { lat: tenth(at.lat), lon: tenth(at.lon) };
}
