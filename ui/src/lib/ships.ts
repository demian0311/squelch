// Ships heard on AIS: what family a ship is, how big it draws, where it will be soon, which ship is ours, and the rows.
// Pure logic for ShipsMap and ShipsScreen. Mockup 2026-12-17, issue "Ships near you" (#81).
import * as unit from './units.svelte';
import { KM_PER_MI, KM_PER_NM } from './units.svelte';
import type { Ship, ShipInfo } from './api';
import type { MapLimits, MapView } from './mapview';
import mids from './mids.json';
import { kmBetween } from './repeaters';
import { shortAgo } from './repscreen';
import { fromKm, toKm } from './terrain';

export type Family = 'passenger' | 'fast' | 'cargo' | 'tanker' | 'tug' | 'patrol' | 'sail' | 'motor' | 'fishing' | 'service' | 'other' | 'unknown';
export type Point = { lat: number; lon: number };

/** AIS ship type (ITU-R M.1371): 60s passenger, 40s high-speed craft, 70s cargo, 80s tanker, 36 sailing, 37 pleasure, 30 fishing, 31, 32 and 52 tugs, 35, 51 and 55 military, rescue and police, 34, 50, 53 and 58 small service craft; null until the static report arrives. */
export function shipFamily(type: number | null): Family {
  if (type === null) return 'unknown';
  if (type >= 60 && type <= 69) return 'passenger';
  if (type >= 40 && type <= 49) return 'fast';
  if (type >= 70 && type <= 79) return 'cargo';
  if (type >= 80 && type <= 89) return 'tanker';
  if (type === 36) return 'sail';
  if (type === 37) return 'motor';
  if (type === 30) return 'fishing';
  if (type === 31 || type === 32 || type === 52) return 'tug';
  if (type === 35 || type === 51 || type === 55) return 'patrol';
  if (type === 34 || type === 50 || type === 53 || type === 58) return 'service';
  return 'other';
}

export const FAMILIES: Family[] = ['passenger', 'fast', 'cargo', 'tanker', 'tug', 'patrol', 'sail', 'motor', 'fishing', 'service', 'other', 'unknown'];

export const FAMILY_WORD: Record<Family, string> = {
  passenger: 'Passenger',
  fast: 'Fast ferry',
  cargo: 'Cargo',
  tanker: 'Tanker',
  tug: 'Tug',
  patrol: 'Patrol or rescue',
  sail: 'Sailing boat',
  motor: 'Motor boat',
  fishing: 'Fishing',
  service: 'Pilot or service',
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
  tug: 'var(--orange)',
  patrol: 'var(--fg-bright)',
  sail: '#a585c9',
  motor: '#a585c9',
  fishing: 'var(--orange)',
  service: 'var(--fg-bright)',
  other: 'var(--fg-dim)',
  unknown: 'var(--fg-bright)',
};

export type SizeStep = 0 | 1 | 2;
export const SMALL_UNDER_M = 30;
export const MEDIUM_UNDER_M = 150;
/** A ship is never drawn shorter than this, px, per size step; under these it was lost against the land (#101). */
export const LEAST_PX: [number, number, number] = [23, 27, 33];

/** Small under 30 m, medium under 150 m, else large; no length is small. */
export function sizeStep(length_m: number | null): SizeStep {
  if (length_m === null || length_m < SMALL_UNDER_M) return 0;
  return length_m < MEDIUM_UNDER_M ? 1 : 2;
}

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** Initial bearing from `a` to `b`, degrees true 0-360. */
export function bearing(a: Point, b: Point): number {
  const dl = rad(b.lon - a.lon);
  const y = Math.sin(dl) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(dl);
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** A ship slower than this is not going anywhere. */
export const MIN_MOVING_KN = 0.5;

/** Where the ship will be in `minutes` at its speed and course; null when it is not moving, or speed, course or position are unknown. */
export function ahead(s: Pick<Ship, 'lat' | 'lon' | 'speed' | 'course' | 'heading'>, minutes: number): Point | null {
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

/** Your ship's last position says where you are for this long; past it the ship may have turned or left port. */
export const PLACE_MS = 3 * 3600_000;
/** Where your ship is now, from its last position, speed and course: on another band it is not heard. Null once that is too old. */
export function shipPlace(s: Pick<Ship, 'lat' | 'lon' | 'speed' | 'course' | 'heading' | 'pos_ms'>, nowMs: number): Point | null {
  const age = Math.max(0, nowMs - s.pos_ms);
  if (s.lat === null || s.lon === null || age > PLACE_MS) return null;
  return ahead(s, age / 60_000) ?? { lat: s.lat, lon: s.lon };
}

/** On a screen that hears no ships, distances are measured from your ship for this long (owner, 2026-12-29, #151). */
export const TRUST_MS = 30 * 60_000;
/** Your ship on a screen that hears no ships. */
export interface Aboard {
  ship: Ship;
  /** moved on at its last speed and course for `TRUST_MS`, then left there */
  at: Point;
  /** distances may be measured from `at`; else it is only drawn, faded */
  trusted: boolean;
  /** its name, and how old its position is once that is old */
  label: string;
}
export function aboardNow(ship: Ship | null, nowMs: number): Aboard | null {
  if (!ship || nowMs - ship.pos_ms > PLACE_MS) return null;
  const at = shipPlace(ship, Math.min(nowMs, ship.pos_ms + TRUST_MS));
  const age = placeAge(ship, nowMs);
  if (!at || !age) return null;
  return { ship, at, trusted: nowMs - ship.pos_ms <= TRUST_MS, label: age.old ? `${shipName(ship)} · ${age.ago}` : shipName(ship) };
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

/** How sure the place a ship is drawn at is. A position is exact when sent; after that the ship sails on unseen. */
export interface PlaceAge {
  /** "4 min ago" */
  ago: string;
  /** silent for longer than a ship like it leaves between two reports */
  old: boolean;
  /** old, and it may well have left: drawn faded. One that stood still keeps its place for `MEASURE_MS` */
  unsure: boolean;
  /** how far it can be from there now at the speed it last gave, km; 0 for one that stood still or gave none */
  driftKm: number;
}
export function placeAge(s: Pick<Ship, 'lat' | 'lon' | 'pos_ms' | 'speed' | 'status'>, nowMs: number): PlaceAge | null {
  if (s.lat === null || s.lon === null) return null;
  const ms = Math.max(0, nowMs - s.pos_ms);
  const kn = s.speed !== null && s.speed >= MIN_MOVING_KN ? s.speed : 0;
  const still = s.speed !== null ? s.speed < MIN_MOVING_KN : s.status === 1 || s.status === 5;
  const old = ms > ownSilenceMs(s);
  return { ago: `${shortAgo(ms / 1000)} ago`, old, unsure: still ? ms > MEASURE_MS : old, driftKm: (kn * KM_PER_NM * ms) / 3600_000 };
}
/** "20 s ago", and once that is old how far off it can be: "4 min ago, within 1.5 mi". */
export const placeAgeWord = (a: PlaceAge): string => (a.old && a.driftKm > 0 ? `${a.ago}, ${unit.within(a.driftKm)}` : a.ago);

/** "Last seen 10:57 PM", for a ship whose position is old: a time of day does not tick. */
export const lastSeen = (s: Pick<Ship, 'pos_ms'>): string => `Last seen ${new Date(s.pos_ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;

/** Said for a ship that has sent no position yet, until one that reports every 3 minutes would have. */
export const placeDue = (s: Pick<Ship, 'lat' | 'first_ms' | 'away_ms'>, nowMs: number): string =>
  s.lat === null && nowMs - s.first_ms - (s.away_ms ?? 0) <= OWN_RECENT_SLOW_MS ? 'Position comes within 3 minutes' : '';

/** A place in the log older than this says nothing about where the ship is. */
export const LAST_PLACED_MS = 24 * 3600_000;
/** The ship whose place in the log the map opens at while no ship has sent a position: yours, else the loudest. */
export function toPlace(ships: Ship[], own: Ship | null): number | null {
  if (!ships.length || ships.some((s) => s.lat !== null)) return null;
  return (own ?? ships.reduce((a, s) => (s.power_db > a.power_db ? s : a))).mmsi;
}

/** The ship we are on: the loudest one still heard, 6 dB above every other, once heard for 2 minutes and with a position;
 * null when none stands out or the user said no. Time on another band is not silence. A ship heard for less time cannot be the guess, but it can rule one out. */
export function guessOwn(ships: Ship[], notMine: Set<number>, nowMs: number): Ship | null {
  const [top, next] = ships.filter((s) => nowMs - s.last_ms - (s.away_ms ?? 0) <= ownSilenceMs(s) && !notMine.has(s.mmsi)).sort((a, b) => b.power_db - a.power_db);
  if (!top || top.lat === null || top.lon === null || top.last_ms - top.first_ms < OWN_HEARD_MS) return null;
  return !next || top.power_db - next.power_db >= OWN_LOUDER_DB ? top : null;
}

/** The ship we are on: the one the user said is theirs while it is in the list, else the guess. */
export const ownShip = (ships: Ship[], mine: number | null, notMine: Set<number>, nowMs: number): Ship | null =>
  ships.find((s) => s.mmsi === mine) ?? guessOwn(ships, notMine, nowMs);

/** The engine's list with the user's own ship kept in it as last heard: the engine drops a ship silent for 20 minutes
 * (`FORGET_MS`), yours stays. One that is back but has sent no position yet keeps the old one. */
export function withMine(ships: Ship[], last: Ship | null): Ship[] {
  if (!last) return ships;
  const back = ships.find((s) => s.mmsi === last.mmsi);
  if (!back) return [...ships, last];
  if (back.lat !== null && back.lon !== null) return ships;
  const { lat, lon, pos_ms, speed, course, heading, status } = last;
  return ships.map((s) => (s === back ? { ...s, lat, lon, pos_ms, speed, course, heading, status } : s));
}
/** Whether your ship is still shown where it was last heard. */
export const mineKept = (last: Ship | null, nowMs: number) => last !== null && nowMs - last.pos_ms < PLACE_MS;

/** How long the user's own ship may be missing from the engine's list, once it is too old to show (`mineKept`), before
 * "My ship" is forgotten: Marine reopened after hours on another band has this long to hear it again. */
export const MINE_GONE_MS = 5 * 60_000;
/** Whether "My ship" still stands; `seenMs` is when the ship was last in the list, or when listening began. */
export const mineStands = (seenMs: number, nowMs: number) => nowMs - seenMs < MINE_GONE_MS;

/** A shore station's MMSI is 00 and seven digits, so as a number it has at most seven. */
export const isStation = (mmsi: number) => mmsi < 10_000_000;

const MIDS: Record<string, string> = mids;
/** The country a ship is registered in: the first three digits of its MMSI (`mids.json`, from the ITU's table by way of Wikipedia). */
export const flagOf = (mmsi: number): string | null => (mmsi >= 200_000_000 && mmsi < 800_000_000 ? (MIDS[String(mmsi).slice(0, 3)] ?? null) : null);

/** Ships that have sent no name get the one on their FCC licence; a ship that needs none stays the same object. */
export const withListed = (ships: Ship[], listed: Record<string, string>): Ship[] =>
  ships.map((s) => (s.name?.trim() || !listed[s.mmsi] ? s : { ...s, listed: listed[s.mmsi] }));

/** Short forms with a vowel in them; one without (MSC, CGM, NYK) is told by that. */
const KEEP_CAPS = new Set(['CMA', 'USS', 'USNS', 'USCG', 'USCGC', 'USAV', 'USA', 'US', 'NOAA', 'OOCL', 'HMAS', 'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII', 'XIII', 'XIV', 'XVI']);
/** No vowel, yet words. */
const NOT_SHORT = new Set(['ST', 'MR', 'MRS', 'DR', 'JR', 'SR', 'MT']);
const SMALL_WORDS = new Set(['of', 'the', 'and', 'on', 'in', 'at', 'de', 'la', 'del', 'du', 'da', 'von', 'van', 'der', 'den']);
/** "HARMONY OF THE SEAS" as "Harmony of the Seas". AIS has capital letters only; a name with small letters in it stays as it is. */
export function niceName(name: string): string {
  if (/[a-z]/.test(name)) return name;
  const word = (w: string) =>
    KEEP_CAPS.has(w) || /\d/.test(w) || (!/[AEIOUY]/.test(w) && !NOT_SHORT.has(w))
      ? w
      : w[0] + w.slice(1).toLowerCase().replace(/^(')(\p{L})(?=\p{L})/u, (_, q: string, c: string) => (/[DLO]/.test(w[0]) ? q + c.toUpperCase() : q + c)).replace(/^c(\p{L})(?=\p{L}{2})/u, (m, c: string) => (w[0] === 'M' ? `c${c.toUpperCase()}` : m));
  return name
    .split(/\s+/)
    .map((w, i) => (i && SMALL_WORDS.has(w.toLowerCase()) ? w.toLowerCase() : w.replace(/[\p{L}\d']+/gu, word)))
    .join(' ');
}

/** The name it sent, else the one on its licence, else what the MMSI tells: "US ship". */
export function shipName(s: Pick<Ship, 'name' | 'mmsi' | 'listed'>): string {
  const flag = flagOf(s.mmsi);
  const sent = s.name?.trim() || s.listed;
  return sent ? niceName(sent) : flag ? `${flag} ship` : `MMSI ${s.mmsi}`;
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
  return !placed.length || placed.some((s) => kmBetween(site, { lat: s.lat!, lon: s.lon! }) < SITE_FAR_KM) ? site : null;
}

export interface ShipRow {
  ship: Ship;
  /** from the own ship, else the site; null without a position or without a place to measure from */
  km: number | null;
  bearing: number | null;
}

/** Your ship's position says nothing about how far the others are once it is older than this. */
export const MEASURE_MS = 20 * 60_000;
/** Nearest first from `measureFrom`, with no distances from an old position of your ship; ships with no position last, by name. The own ship is not a row. */
export function shipRows(ships: Ship[], own: Ship | null, site: Point | null, nowMs: number): ShipRow[] {
  const from = own && nowMs - own.pos_ms > MEASURE_MS ? null : measureFrom(ships, own, site);
  const rows = ships
    .filter((s) => s.mmsi !== own?.mmsi)
    .map<ShipRow>((ship) => {
      if (!from || ship.lat === null || ship.lon === null) return { ship, km: null, bearing: null };
      const p = { lat: ship.lat, lon: ship.lon };
      return { ship, km: kmBetween(from, p), bearing: bearing(from, p) };
    });
  const byName = (a: ShipRow, b: ShipRow) => shipName(a.ship).localeCompare(shipName(b.ship));
  return rows.sort((a, b) => (a.km === null ? 1 : 0) - (b.km === null ? 1 : 0) || (a.km !== null && b.km !== null ? a.km - b.km : 0) || byName(a, b));
}

/** Nearer to your ship than this is close, miles. */
export const CLOSE_MI = 5;
/**
 * The ships close to yours now, by MMSI, with how far off they are in km. One at anchor or moored is no news, nor is one
 * lying still while you do. None from an old position, yours or theirs: it can be miles from there.
 */
export function closeShips(rows: ShipRow[], own: Ship | null, nowMs: number): Map<number, number> {
  const out = new Map<number, number>();
  const old = (s: Ship) => placeAge(s, nowMs)?.old ?? true;
  if (!own || old(own)) return out;
  const moves = (s: Ship) => (s.speed ?? 0) >= MIN_MOVING_KN;
  for (const { ship: s, km } of rows) {
    if (km === null || km > CLOSE_MI * KM_PER_MI || old(s)) continue;
    if (moves(s) || (moves(own) && s.status !== 1 && s.status !== 5)) out.set(s.mmsi, km);
  }
  return out;
}

/** A pass farther ahead than this is not told, minutes: ships turn. */
export const PASS_MIN = 30;
/** Two ships whose speeds and courses differ by less than this keep their distance, knots: when they pass is noise. */
const PASS_LEAST_KN = 1;
/** Speed and course are not exact enough to call a pass nearer than this, miles. */
const PASS_LEAST_MI = 0.2;
/** How two ships pass if both hold speed and course. */
export interface Pass {
  /** how near, km */
  km: number;
  /** minutes until then; negative once it is past */
  min: number;
}
/** km/min east and north; null for one that moves and gave no direction, or gave no speed. */
function velocity(s: Ship): [number, number] | null {
  if (s.speed === null) return null;
  if (s.speed < MIN_MOVING_KN) return [0, 0];
  const dir = s.course ?? s.heading;
  if (dir === null) return null;
  const v = (s.speed * KM_PER_NM) / 60;
  return [v * Math.sin(rad(dir)), v * Math.cos(rad(dir))];
}
/** Where and when `s` is nearest to `own`, each first moved on from its last position to now. Null when it cannot be told, or they keep their distance. */
export function passOf(own: Ship, s: Ship, nowMs: number): Pass | null {
  if ([own, s].some((x) => placeAge(x, nowMs)?.old ?? true)) return null;
  const [a, b, va, vb] = [shipPlace(own, nowMs), shipPlace(s, nowMs), velocity(own), velocity(s)];
  if (!a || !b || !va || !vb) return null;
  const kmPerDeg = (6371 * Math.PI) / 180;
  const x = (((b.lon - a.lon + 540) % 360) - 180) * kmPerDeg * Math.cos(rad((a.lat + b.lat) / 2));
  const y = (b.lat - a.lat) * kmPerDeg;
  const [vx, vy] = [vb[0] - va[0], vb[1] - va[1]];
  const v2 = vx * vx + vy * vy;
  if (Math.sqrt(v2) < (PASS_LEAST_KN * KM_PER_NM) / 60) return null;
  const min = -(x * vx + y * vy) / v2;
  return { km: Math.hypot(x + vx * min, y + vy * min), min };
}
/** "0.8 mi away". */
const passAway = (km: number) => `${km < PASS_LEAST_MI * KM_PER_MI ? `under ${unit.far(PASS_LEAST_MI * KM_PER_MI)}` : unit.far(km)} away`;
/** "Passes 0.8 mi away in 6 min", for a ship that comes close soon; "Moving away" only for one that is close now. */
export function passWord(p: Pass | null, isClose: boolean): string | null {
  if (!p) return null;
  if (p.min < -0.5) return isClose ? 'Moving away' : null;
  if (p.km > CLOSE_MI * KM_PER_MI || p.min > PASS_MIN) return null;
  if (p.min < 0.5) return 'Nearest now';
  return `Passes ${passAway(p.km)} in ${Math.round(p.min)} min`;
}
/** What each row says of its pass, by MMSI. A ship at anchor or moored says nothing. */
export function passWords(rows: ShipRow[], own: Ship | null, close: ReadonlyMap<number, number>, nowMs: number): Map<number, string> {
  const out = new Map<number, string>();
  if (!own) return out;
  for (const { ship: s } of rows) {
    if (s.status === 1 || s.status === 5) continue;
    const w = passWord(passOf(own, s, nowMs), close.has(s.mmsi));
    if (w) out.set(s.mmsi, w);
  }
  return out;
}

/** A pass this near in time is told on the other screens, minutes. */
export const NOTICE_MIN = 10;
/** A ship that will pass close to yours, as last worked out: it stands while another band is open and no ship is heard. */
export interface Coming {
  ship: Ship;
  km: number;
  /** when it is nearest */
  atMs: number;
}
/** The ships that will pass close to yours within `PASS_MIN`, soonest first. */
export function comingBy(ships: Ship[], own: Ship | null, nowMs: number): Coming[] {
  if (!own) return [];
  return ships
    .flatMap((ship) => {
      if (ship.mmsi === own.mmsi || isStation(ship.mmsi) || ship.status === 1 || ship.status === 5) return [];
      const p = passOf(own, ship, nowMs);
      return p && p.min > 0 && p.min <= PASS_MIN && p.km <= CLOSE_MI * KM_PER_MI ? [{ ship, km: p.km, atMs: nowMs + p.min * 60_000 }] : [];
    })
    .sort((a, b) => a.atMs - b.atMs);
}
/** The one to tell now: the soonest within `NOTICE_MIN`, but for those the user put away less than `PASS_MIN` ago. */
export const noticeOf = (coming: Coming[], hidden: ReadonlyMap<number, number>, nowMs: number): Coming | null =>
  coming.find((c) => c.atMs > nowMs - 30_000 && c.atMs <= nowMs + NOTICE_MIN * 60_000 && nowMs - (hidden.get(c.ship.mmsi) ?? -Infinity) >= PASS_MIN * 60_000) ?? null;
/** "passes 0.8 mi away in 6 min"; "should pass" once the ships are no longer heard and it can have turned. */
export function noticeWord(c: Coming, heard: boolean, nowMs: number): string {
  const min = Math.round((c.atMs - nowMs) / 60_000);
  return `${heard ? 'passes' : 'should pass'} ${passAway(c.km)} ${min < 1 ? 'about now' : `in ${min} min`}`;
}

export interface RowGroup {
  title: string;
  rows: ShipRow[];
}
export const CLOSE_TITLE = 'Close to your ship';
/** The ships close to yours first, then the rows under what the ships are doing, in the order given; empty groups are left out. */
export function rowGroups(all: ShipRow[], close: ReadonlyMap<number, number> = new Map()): RowGroup[] {
  const rows = all.filter((r) => !close.has(r.ship.mmsi));
  const placed = (r: ShipRow) => r.ship.lat !== null && r.ship.lon !== null;
  const moving = (r: ShipRow) => (r.ship.speed ?? 0) >= MIN_MOVING_KN;
  return [
    { title: CLOSE_TITLE, rows: all.filter((r) => close.has(r.ship.mmsi)) },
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
 * harbour full of them into one spot. `keep` (your own ship) is always in it, with `roundKm` on every side of it. Points in km; `aspect` is width over height.
 */
export function frameShips(points: { x: number; y: number }[], aspect: number, lim: MapLimits, keep: { x: number; y: number } | null = null, roundKm = 0): MapView {
  if (!points.length) return { x: 0, y: 0, halfKm: 8 };
  const mid = (v: number[]) => v.sort((a, b) => a - b)[Math.floor((v.length - 1) / 2)];
  const mx = mid(points.map((p) => p.x));
  const my = mid(points.map((p) => p.y));
  const far = (p: { x: number; y: number }) => Math.hypot(p.x - mx, p.y - my);
  const reach = Math.max(FRAME_NEAR_KM, FRAME_FAR * mid(points.map(far)));
  const group = points.filter((p) => far(p) <= reach);
  if (keep) group.push({ x: keep.x - roundKm, y: keep.y - roundKm }, { x: keep.x + roundKm, y: keep.y + roundKm });
  const xs = group.map((p) => p.x);
  const ys = group.map((p) => p.y);
  const [w, e, n, s] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const need = Math.max(FRAME_NEAREST_KM, FRAME_ROOM * Math.max((s - n) / 2, (e - w) / 2 / aspect));
  const halfKm = Math.min(lim.widestKm, FRAME_NEAREST_KM * FRAME_STEP ** Math.ceil(Math.log(need / FRAME_NEAREST_KM) / Math.log(FRAME_STEP) - 1e-9));
  const grid = halfKm / 8;
  return { x: Math.round((w + e) / 2 / grid) * grid || 0, y: Math.round((n + s) / 2 / grid) * grid || 0, halfKm };
}

/** The direction at the top of a map turned with the ship, in whole degrees: where its bow points, as its hull is drawn, so
 * the hull is upright; its course only while it moves and sends no heading; `last` when it sends neither. */
export function shipUp(s: Pick<Ship, 'speed' | 'course' | 'heading'>, last: number | null): number | null {
  const kn = s.speed ?? 0;
  const dir = s.heading ?? (kn >= MIN_MOVING_KN ? s.course : null);
  return dir === null ? last : Math.round(dir) % 360;
}

type Km = { x: number; y: number };
/** A point in km east and south, on a map turned so that `up` degrees is at the top. `turned(p, -up)` turns it back. */
export function turned(p: Km, up: number): Km {
  if (!up) return { x: p.x, y: p.y };
  const c = Math.cos(rad(up));
  const s = Math.sin(rad(up));
  return { x: p.x * c + p.y * s, y: p.y * c - p.x * s };
}

/** Where a map in km is measured from, and the direction at its top. */
export type Origin = Point & { up: number };
/** A view kept over the same ground, at the same zoom, when the map's origin or direction changes. A turn goes round
 * the first of `ships` in view, so that one stays where it is on screen, else round the middle. */
export function reanchored(v: MapView, was: Origin, now: Origin, aspect: number, ships: Point[]): MapView {
  const spot = (o: Origin, lon: number, lat: number) => {
    const [x, y] = toKm(o, lon, lat);
    return turned({ x, y }, o.up);
  };
  for (const ship of ships) {
    const a = spot(was, ship.lon, ship.lat);
    if (Math.abs(a.x - v.x) > v.halfKm * aspect || Math.abs(a.y - v.y) > v.halfKm) continue;
    const b = spot(now, ship.lon, ship.lat);
    return { x: v.x - a.x + b.x, y: v.y - a.y + b.y, halfKm: v.halfKm };
  }
  const p = turned(v, -was.up);
  return { ...spot(now, ...fromKm(was, p.x, p.y)), halfKm: v.halfKm };
}

/** On a turned map your ship sits this share of the half-height under the middle, so more shows ahead. */
export const SHIP_LOW = 0.4;
/** `frameShips` on a turned map: your ship low, and every ship that one shows, and `roundKm` round yours, still in view. */
export function frameAhead(points: Km[], aspect: number, lim: MapLimits, own: Km, roundKm = 0): MapView {
  const base = frameShips(points, aspect, lim, own, roundKm);
  const shown = points.filter((p) => Math.abs(p.y - base.y) <= base.halfKm && Math.abs(p.x - base.x) <= base.halfKm * aspect);
  if (roundKm) shown.push({ x: own.x, y: own.y - roundKm }, { x: own.x, y: own.y + roundKm });
  const at = (halfKm: number): MapView => ({ x: base.x, y: own.y - SHIP_LOW * halfKm, halfKm });
  let v = at(base.halfKm);
  while (v.halfKm < lim.widestKm && !shown.every((p) => Math.abs(p.y - v.y) <= v.halfKm * 0.95)) v = at(Math.min(lim.widestKm, v.halfKm * FRAME_STEP));
  return v;
}

/** Where the Ships screen parks the capture: the middle of the two AIS channels, as the engine's `ais::CENTER_HZ`. */
export const SHIPS_CENTRE_HZ = 161_800_000;
/** A list that is the same object each time, so nothing redraws for "still none". */
export const NO_SHIPS: Ship[] = [];

/** The screen's sub-line; nothing while neither channel is received. */
export function shipsSay(ships: Ship[], channels: number[]): string {
  if (!channels.length) return '';
  const n = ships.filter((s) => !isStation(s.mmsi)).length;
  if (!n) return 'Listening for ships (AIS)';
  return `Listening for ships (AIS) · ${n} heard`;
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
