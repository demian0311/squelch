// Ships heard on AIS: what family a ship is, how big it draws, where it will be soon, which ship is ours, and the rows.
// Pure logic for ShipsMap and ShipsScreen. Mockup 2026-12-17, issue "Ships near you" (#81).
import type { Ship, ShipInfo } from './api';
import type { MapLimits, MapView } from './mapview';
import mids from './mids.json';
import { kmBetween } from './repeaters';

export type Family = 'passenger' | 'fast' | 'cargo' | 'tanker' | 'pleasure' | 'fishing' | 'other' | 'unknown';
export type Point = { lat: number; lon: number };

/** AIS ship type (ITU-R M.1371): 60s passenger, 40s high-speed craft, 70s cargo, 80s tanker, 36 sailing, 37 pleasure, 30 fishing; null until the static report arrives. */
export function shipFamily(type: number | null): Family {
  if (type === null) return 'unknown';
  if (type >= 60 && type <= 69) return 'passenger';
  if (type >= 40 && type <= 49) return 'fast';
  if (type >= 70 && type <= 79) return 'cargo';
  if (type >= 80 && type <= 89) return 'tanker';
  if (type === 36 || type === 37) return 'pleasure';
  if (type === 30) return 'fishing';
  return 'other';
}

export const FAMILIES: Family[] = ['passenger', 'fast', 'cargo', 'tanker', 'pleasure', 'fishing', 'other', 'unknown'];

export const FAMILY_WORD: Record<Family, string> = {
  passenger: 'Passenger',
  fast: 'Fast ferry',
  cargo: 'Cargo',
  tanker: 'Tanker',
  pleasure: 'Sailing or pleasure',
  fishing: 'Fishing',
  other: 'Other',
  unknown: 'Not said yet',
};

/** The types with a job a newcomer knows, by AIS ship type code (https://gpsd.gitlab.io/gpsd/AIVDM.html, table 11). */
const JOB: Record<number, string> = {
  31: 'Towing', 32: 'Towing', 33: 'Dredger', 34: 'Dive boat', 35: 'Military', 50: 'Pilot boat', 51: 'Search and rescue', 52: 'Tug', 53: 'Port tender', 54: 'Pollution control', 55: 'Law enforcement', 58: 'Medical',
};
/** What a ship is, in words; null until it says. */
export const kindWord = (type: number | null): string | null => (type === null ? null : (JOB[type] ?? FAMILY_WORD[shipFamily(type)]));

/** The fill of a family's hull; theme variables where the app has one, the purple has none. */
export const FAMILY_COLOUR: Record<Family, string> = {
  passenger: 'var(--accent)',
  fast: 'var(--cyan)',
  cargo: 'var(--green)',
  tanker: 'var(--red)',
  pleasure: '#a585c9',
  fishing: 'var(--orange)',
  other: 'var(--fg-dim)',
  unknown: 'var(--fg-dim)',
};

/** Hulls seen from above, bow up, about 12 units from the middle to the bow. `unknown` is the chart plotters' triangle. */
export const HULL: Record<Family, string> = {
  passenger: 'M0 -12C4 -7 5 -3 5 4L5 9Q5 11 0 11Q-5 11 -5 9L-5 4C-5 -3 -4 -7 0 -12Z',
  fast: 'M-4 -11L-2 -6L-2 10L-6 10L-6 -6ZM4 -11L6 -6L6 10L2 10L2 -6ZM-6 -2H6V7H-6Z',
  cargo: 'M0 -12L5 -5L5 11L-5 11L-5 -5Z',
  tanker: 'M0 -12C5 -6 5 -4 5 0L5 11L-5 11L-5 0C-5 -4 -5 -6 0 -12Z',
  pleasure: 'M0 -10C3 -5 3 3 2 9L-2 9C-3 3 -3 -5 0 -10Z',
  fishing: 'M0 -8C3 -4 3 2 3 7L-3 7C-3 2 -3 -4 0 -8Z',
  other: 'M0 -10C4 -6 4 0 4 8L-4 8C-4 0 -4 -6 0 -10Z',
  unknown: 'M0 -9L6 8L-6 8Z',
};

/** Each hull shape's length and width in its own units, to draw it at true size. */
export const HULL_SIZE: Record<Family, [length: number, width: number]> = {
  passenger: [23, 10], fast: [21, 12], cargo: [23, 10], tanker: [23, 10], pleasure: [19, 6], fishing: [15, 6], other: [18, 8], unknown: [17, 12],
};
/** A ship that does not say its width is about this share of its length. */
const BEAM_SHARE = 0.16;

/** How a hull is scaled: true size once that is longer on screen than its symbol, else the symbol. Pixels per unit, across and along. */
export function hullScale(s: Pick<Ship, 'ship_type' | 'length_m' | 'beam_m'>, kmPerPx: number): { x: number; y: number; true: boolean } {
  const [long, wide] = HULL_SIZE[shipFamily(s.ship_type)];
  const symbol = SIZE_SCALE[sizeStep(s.length_m)];
  if (!s.length_m) return { x: symbol, y: symbol, true: false };
  const y = s.length_m / 1000 / kmPerPx / long;
  if (y <= symbol) return { x: symbol, y: symbol, true: false };
  return { x: (s.beam_m || s.length_m * BEAM_SHARE) / 1000 / kmPerPx / wide, y, true: true };
}

export type SizeStep = 0 | 1 | 2;
export const SMALL_UNDER_M = 30;
export const MEDIUM_UNDER_M = 150;
/** Glyph scale per size step; under these the ships were lost against the land (#101). */
export const SIZE_SCALE: [number, number, number] = [1.3, 1.5, 1.95];

/** Small under 30 m, medium under 150 m, else large; no length is small. */
export function sizeStep(length_m: number | null): SizeStep {
  if (length_m === null || length_m < SMALL_UNDER_M) return 0;
  return length_m < MEDIUM_UNDER_M ? 1 : 2;
}

export const KM_PER_NM = 1.852;
export const kmToNm = (km: number) => km / KM_PER_NM;
export const nmToKm = (nm: number) => nm * KM_PER_NM;

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** Distance in km and nautical miles. */
export function distance(a: Point, b: Point): { km: number; nm: number } {
  const km = kmBetween(a, b);
  return { km, nm: kmToNm(km) };
}

/** Initial bearing from `a` to `b`, degrees true 0-360. */
export function bearing(a: Point, b: Point): number {
  const dl = rad(b.lon - a.lon);
  const y = Math.sin(dl) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(dl);
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** A ship slower than this is not going anywhere. */
export const MIN_MOVING_KN = 0.5;
export const AHEAD_MIN = 10;
/** Close in, 10 minutes runs off the map: the line is 2 minutes long there. */
export const AHEAD_CLOSE_MIN = 2;
export const AHEAD_CLOSE_HALF_KM = 4;
export const aheadMinutes = (halfKm: number) => (halfKm <= AHEAD_CLOSE_HALF_KM ? AHEAD_CLOSE_MIN : AHEAD_MIN);

/** Where the ship will be in `minutes` at its speed and course; null when it is not moving, or speed, course or position are unknown. */
export function ahead(s: Pick<Ship, 'lat' | 'lon' | 'speed' | 'course' | 'heading'>, minutes = AHEAD_MIN): Point | null {
  if (s.lat === null || s.lon === null || s.speed === null || s.speed < MIN_MOVING_KN) return null;
  const dir = s.course ?? s.heading;
  if (dir === null) return null;
  const d = (s.speed * KM_PER_NM * minutes) / 60 / 6371;
  const b = rad(dir);
  const la = rad(s.lat);
  const lat2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
  const lon2 = rad(s.lon) + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(lat2));
  return { lat: deg(lat2), lon: deg(lon2) };
}

export const OWN_HEARD_MS = 120_000;
export const OWN_RECENT_MS = 120_000;
/** A moored or anchored Class A ship, or a Class B under 2 knots, reports only every 3 minutes (ITU-R M.1371): wait past that. */
export const OWN_RECENT_SLOW_MS = 210_000;
export const SLOW_REPORT_KN = 2;
export const OWN_LOUDER_DB = 6;
/** How long "I'm on land" or "Not my ship" stands before the guess forgets it. */
export const ANSWER_MS = 6 * 3600_000;

/** A ship the user said is not theirs, and when that was. */
export interface Refused {
  mmsi: number;
  ms: number;
}
export const refusedNow = (refused: Refused[], nowMs: number): Set<number> => new Set(refused.filter((r) => nowMs - r.ms < ANSWER_MS).map((r) => r.mmsi));

/** How long a ship may be silent and still be the one we are on: longer for one that reports every 3 minutes. */
export function ownSilenceMs(s: Pick<Ship, 'status' | 'speed'>): number {
  const slow = s.status === 1 || s.status === 5 || (s.speed !== null && s.speed < SLOW_REPORT_KN);
  return slow ? OWN_RECENT_SLOW_MS : OWN_RECENT_MS;
}

/** The ship we are on: the loudest one still heard, 6 dB above every other, once heard for 2 minutes and with a position;
 * null when none stands out or the user said no. A ship heard for less time cannot be the guess, but it can rule one out. */
export function guessOwn(ships: Ship[], notMine: Set<number>, nowMs: number): Ship | null {
  const [top, next] = ships.filter((s) => nowMs - s.last_ms <= ownSilenceMs(s) && !notMine.has(s.mmsi)).sort((a, b) => b.power_db - a.power_db);
  if (!top || top.lat === null || top.lon === null || top.last_ms - top.first_ms < OWN_HEARD_MS) return null;
  return !next || top.power_db - next.power_db >= OWN_LOUDER_DB ? top : null;
}

/** A shore station's MMSI is 00 and seven digits, so as a number it has at most seven. */
export const isStation = (mmsi: number) => mmsi < 10_000_000;

const MIDS: Record<string, string> = mids;
/** The country a ship is registered in: the first three digits of its MMSI (`mids.json`, from the ITU's table by way of Wikipedia). */
export const flagOf = (mmsi: number): string | null => (mmsi >= 200_000_000 && mmsi < 800_000_000 ? (MIDS[String(mmsi).slice(0, 3)] ?? null) : null);

/** Ships that have sent no name get the one on their FCC licence; a ship that needs none stays the same object. */
export const withListed = (ships: Ship[], listed: Record<string, string>): Ship[] =>
  ships.map((s) => (s.name?.trim() || !listed[s.mmsi] ? s : { ...s, listed: listed[s.mmsi] }));

/** The name it sent, else the one on its licence, else what the MMSI tells: "US ship". */
export function shipName(s: Pick<Ship, 'name' | 'mmsi' | 'listed'>): string {
  const flag = flagOf(s.mmsi);
  return s.name?.trim() || s.listed || (flag ? `${flag} ship` : `MMSI ${s.mmsi}`);
}

/** Where to read more about a ship in the browser. */
export function shipLinks(mmsi: number, info: Pick<ShipInfo, 'known' | 'page'> | null): { label: string; url: string }[] {
  const page = info?.known && info.page ? [{ label: info.page.includes('wikipedia.org') ? 'Wikipedia' : 'Wikidata', url: info.page }] : [];
  return flagOf(mmsi) ? [...page, { label: 'VesselFinder', url: `https://www.vesselfinder.com/vessels/details/${mmsi}` }] : page;
}

/** What Wikidata adds to a ship's card, in words; a run by its owner says so once. */
export function infoFacts(i: ShipInfo | null): [string, string][] {
  if (!i?.known) return [];
  const f: [string, string][] = [
    // "ship" says nothing, and the line above the facts often says the type already
    ['Type', /^(ship|vessel)$/i.test(i.kind) || i.about.toLowerCase().includes(i.kind.toLowerCase()) ? '' : i.kind],
    ['Owner', i.owner],
    ['Run by', i.operator === i.owner ? '' : i.operator],
    ['In service', i.since ? `since ${i.since}` : ''],
    ['IMO', i.imo],
  ];
  return f.filter(([, v]) => v);
}

const STATUS_WORD: Record<number, string> = { 0: 'Under way', 1: 'At anchor', 2: 'Not under command', 3: 'Restricted', 4: 'Held by draught', 5: 'Moored', 6: 'Aground', 7: 'Fishing', 8: 'Sailing' };
/** The navigational status in words; null for "not defined" and codes the screen has no word for. */
export const statusWord = (code: number | null): string | null => (code === null ? null : (STATUS_WORD[code] ?? null));

/** Past this, your site says nothing about the ships heard (you are on a cruise, far from home). */
export const SITE_FAR_KM = 300;

/** Where distances are measured from: the own ship, else the site while some ship is within `SITE_FAR_KM` of it (or
 * none has a position yet), else nothing. */
export function measureFrom(ships: Ship[], own: Ship | null, site: Point | null): Point | null {
  if (own && own.lat !== null && own.lon !== null) return { lat: own.lat, lon: own.lon };
  if (!site) return null;
  const placed = ships.filter((s) => s.lat !== null && s.lon !== null);
  return !placed.length || placed.some((s) => distance(site, { lat: s.lat!, lon: s.lon! }).km < SITE_FAR_KM) ? site : null;
}

export interface ShipRow {
  ship: Ship;
  /** from the own ship, else the site; null without a position or without a place to measure from */
  km: number | null;
  nm: number | null;
  bearing: number | null;
}

/** Nearest first from `measureFrom`; ships with no position last, by name. The own ship is not a row. */
export function shipRows(ships: Ship[], own: Ship | null, site: Point | null): ShipRow[] {
  const from = measureFrom(ships, own, site);
  const rows = ships
    .filter((s) => s.mmsi !== own?.mmsi)
    .map<ShipRow>((ship) => {
      if (!from || ship.lat === null || ship.lon === null) return { ship, km: null, nm: null, bearing: null };
      const p = { lat: ship.lat, lon: ship.lon };
      const d = distance(from, p);
      return { ship, km: d.km, nm: d.nm, bearing: bearing(from, p) };
    });
  const byName = (a: ShipRow, b: ShipRow) => shipName(a.ship).localeCompare(shipName(b.ship));
  return rows.sort((a, b) => (a.km === null ? 1 : 0) - (b.km === null ? 1 : 0) || (a.km !== null && b.km !== null ? a.km - b.km : 0) || byName(a, b));
}

export interface RowGroup {
  title: string;
  rows: ShipRow[];
}
/** The rows under what the ships are doing, in the order given; empty groups are left out. */
export function rowGroups(rows: ShipRow[]): RowGroup[] {
  const placed = (r: ShipRow) => r.ship.lat !== null && r.ship.lon !== null;
  const moving = (r: ShipRow) => (r.ship.speed ?? 0) >= MIN_MOVING_KN;
  return [
    { title: 'Moving', rows: rows.filter((r) => placed(r) && moving(r)) },
    { title: 'Not moving', rows: rows.filter((r) => placed(r) && !moving(r)) },
    { title: 'No position yet', rows: rows.filter((r) => !placed(r)) },
  ].filter((g) => g.rows.length);
}

/** Ships this many times farther out than the middle one do not widen the map. */
const FRAME_FAR = 4;
const FRAME_NEAR_KM = 2.5;
const FRAME_ROOM = 1.3;
const FRAME_NEAREST_KM = 0.4;
/** The view goes in steps, so the map stands still while ships move a little. */
const FRAME_STEP = 1.3;

/**
 * The view that frames the ships by itself: the group round the middle ship, so that one ship far out does not press a
 * harbour full of them into one spot. `keep` (your own ship) is always in it. Points in km; `aspect` is width over height.
 */
export function frameShips(points: { x: number; y: number }[], aspect: number, lim: MapLimits, keep: { x: number; y: number } | null = null): MapView {
  if (!points.length) return { x: 0, y: 0, halfKm: 8 };
  const mid = (v: number[]) => v.sort((a, b) => a - b)[Math.floor((v.length - 1) / 2)];
  const mx = mid(points.map((p) => p.x));
  const my = mid(points.map((p) => p.y));
  const far = (p: { x: number; y: number }) => Math.hypot(p.x - mx, p.y - my);
  const reach = Math.max(FRAME_NEAR_KM, FRAME_FAR * mid(points.map(far)));
  const group = points.filter((p) => far(p) <= reach);
  if (keep) group.push(keep);
  const xs = group.map((p) => p.x);
  const ys = group.map((p) => p.y);
  const [w, e, n, s] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const need = Math.max(FRAME_NEAREST_KM, FRAME_ROOM * Math.max((s - n) / 2, (e - w) / 2 / aspect));
  const halfKm = Math.min(lim.widestKm, FRAME_NEAREST_KM * FRAME_STEP ** Math.ceil(Math.log(need / FRAME_NEAREST_KM) / Math.log(FRAME_STEP) - 1e-9));
  const grid = halfKm / 8;
  return { x: Math.round((w + e) / 2 / grid) * grid || 0, y: Math.round((n + s) / 2 / grid) * grid || 0, halfKm };
}

/** Where the Ships screen parks the capture: the middle of the two AIS channels, as the engine's `ais::CENTER_HZ`. */
export const SHIPS_CENTRE_HZ = 161_800_000;
/** A list that is the same object each time, so nothing redraws for "still none". */
export const NO_SHIPS: Ship[] = [];

/** The screen's sub-line. */
export function shipsSay(ships: Ship[], channels: number[]): string {
  if (!channels.length) return 'Both AIS channels are outside the capture';
  const n = ships.filter((s) => !isStation(s.mmsi)).length;
  if (!n) return 'Listening for ships (AIS)';
  return `${n} ship${n === 1 ? '' : 's'} heard (AIS)`;
}

/** A recording of both channels, as the Ships screen's tape line says it. */
export const TAPE_GB_PER_HOUR = 1.4;
export type Tape = { path: string; bytes: number; full: boolean };
export function tapeWord(tape: Tape | null, last: string | null): string {
  if (tape) {
    const size = tape.bytes < 1e9 ? `${Math.round(tape.bytes / 1e6)} MB` : `${(tape.bytes / 1e9).toFixed(1)} GB`;
    return tape.full ? `Recording stopped at ${size}, the limit` : `Recording the signal · ${size}`;
  }
  if (last) return `Saved ${last.split(/[\\/]/).pop()}`;
  return `${TAPE_GB_PER_HOUR} GB an hour`;
}
