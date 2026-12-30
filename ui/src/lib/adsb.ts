// Aircraft heard on 1090 MHz: list rows, labels and the map's frame.
export const ADSB_CENTRE_HZ = 1_090_000_000;
import * as unit from './units.svelte';
import type { Adsb, Aircraft, Flight, TrackPoint } from './api';
import type { Look } from './planeart';
import type { MapView } from './mapview';
import type { Run } from './plume';
import { kmBetween } from './repeaters';
import { toKm, type Site } from './terrain';

/** A position older than this adds nothing to a trail: the aircraft has moved on since. */
export const STALE_POS_S = 30;
/** Map half-heights to choose from, km: the smallest that holds every aircraft. */
export const MAP_STEPS_KM = [50, 100, 150, 200, 300, 400, 600, 800];

export interface AircraftRow {
  a: Aircraft;
  name: string;
  /** km from the listener, when both positions are known. */
  km: number | null;
}

/** Nearest first when the listener's location is set, then the rest by address so rows stay put. */
const CATEGORY_WORDS: Record<string, string> = { 'High vortex': 'Large', 'High performance': 'Fast' };
const PLANE_SIZES = /^(Light|Medium|Large|Heavy|Fast)$/;

/** The broadcast's category in everyday words. A "high vortex" plane is one in the large class. */
export function categoryText(category: string | null | undefined): string {
  return category ? CATEGORY_WORDS[category] ?? category : '';
}

export function planeKind(category: string | null | undefined): string {
  const text = categoryText(category);
  return PLANE_SIZES.test(text) ? `${text} plane` : text;
}

export function aircraftRows(list: Aircraft[], site: Site | null, freshFirst = false): AircraftRow[] {
  // by the minute, so an order by freshness does not reshuffle with every status
  const minute = (a: Aircraft) => (freshFirst ? Math.floor((a.pos_age_s ?? Infinity) / 60) : 0);
  return list
    .map((a) => ({ a, name: aircraftName(a), km: site && a.lat !== null && a.lon !== null ? kmBetween(site, { lat: a.lat, lon: a.lon }) : null }))
    .sort((x, y) => minute(x.a) - minute(y.a) || (x.km ?? Infinity) - (y.km ?? Infinity) || x.a.icao.localeCompare(y.a.icao));
}

/** The picked row on top, so its details stay in view however the distances change. */
export function pickedFirst(rows: AircraftRow[], icao: string | null): AircraftRow[] {
  const i = rows.findIndex((r) => r.a.icao === icao);
  return i < 1 ? rows : [rows[i], ...rows.slice(0, i), ...rows.slice(i + 1)];
}

export const aircraftName = (a: Aircraft) => a.callsign ?? a.registration ?? a.icao;

export function fmtAlt(ft: number | null): string {
  return ft === null ? '' : unit.height(ft);
}

/** A slower climb or descent than this counts as level. */
const LEVEL_FPM = 200;
/** The name is also the icon's. */
export type Climb = 'climb' | 'descend' | 'level';
/** Which way a plane is going, from the rate it sends; null on the ground and for one that sends none. */
export function climbOf(a: Pick<Aircraft, 'vrate_fpm' | 'on_ground'>): Climb | null {
  if (a.vrate_fpm === null || a.on_ground) return null;
  return Math.abs(a.vrate_fpm) < LEVEL_FPM ? 'level' : a.vrate_fpm > 0 ? 'climb' : 'descend';
}

export function fmtClimb(fpm: number | null): string {
  if (fpm === null || Math.abs(fpm) < LEVEL_FPM) return '';
  return `${fpm > 0 ? '↑' : '↓'} ${unit.climbRate(fpm)}`;
}

/** Altitude, speed and climb in one line. */
export function aircraftLine(a: Aircraft): string {
  return [fmtAlt(a.alt_ft), a.speed_kt !== null ? unit.speedWhole(a.speed_kt) : '', fmtClimb(a.vrate_fpm)].filter(Boolean).join(' · ');
}

export function adsbSummary(info: Adsb | null): string {
  if (!info || !info.aircraft.length) return 'None heard yet';
  const placed = info.aircraft.filter((a) => a.lat !== null).length;
  const n = info.aircraft.length;
  return `${n} aircraft · ${placed} with position · ${info.frames_per_sec.toFixed(0)} messages/s`;
}

export interface MapPlane {
  icao: string;
  name: string;
  /** km east and south of the map centre */
  x: number;
  y: number;
  heading: number | null;
  /** Emergency, advisory or transponder alert. */
  alarm: boolean;
  alt_ft?: number | null;
  /** on the ground: it has no shadow */
  ground?: boolean;
  /** the drawing is tipped nose up or nose down by it */
  climb?: Climb | null;
  /** its kind and airline; without it the map draws a plain arrow */
  look?: Look;
}

/** Past this from every plane in the air, the saved location is not where the radio is: nothing on 1090 MHz carries so far. */
export const SITE_FAR_KM = 500;
/** The listener's location while the planes heard agree with it, else null: a ZIP code does not follow you on a trip. */
export function nearSite(list: Aircraft[], site: Site | null): Site | null {
  if (!site) return null;
  // a plane on the ground is placed with the help of the location, so it says nothing about it
  const up = list.filter((a) => a.lat !== null && a.lon !== null && !a.on_ground);
  return !up.length || up.some((a) => kmBetween(site, { lat: a.lat!, lon: a.lon! }) < SITE_FAR_KM) ? site : null;
}

/** The map keeps its zero point until the planes' middle is this far from it, so a view the user chose holds still. */
const ANCHOR_KM = 150;
/** Room round the outermost plane, as a share of its distance from the middle. */
const FRAME_ROOM = 1.2;

export interface PlaneFrame {
  /** the place at 0, 0 km; near the planes, not their middle */
  centre: Site;
  /** the view that holds every plane, its middle in the middle, in km from `centre` */
  view: MapView;
  planes: MapPlane[];
}

/** The map round the planes and any `extra` points, wherever the listener is. `was` is the last frame's `centre`. */
export function mapFrame(list: Aircraft[], extra: TrackPoint[] = [], was: Site | null = null): PlaneFrame | null {
  const placed = list.filter((a): a is Aircraft & { lat: number; lon: number } => a.lat !== null && a.lon !== null);
  const spots = [...placed.map((a) => ({ lat: a.lat, lon: a.lon })), ...extra.map((p) => ({ lat: p.la, lon: p.lo }))];
  if (!spots.length) return null;
  const span = (v: number[]) => [Math.min(...v), Math.max(...v)];
  const [s, n] = span(spots.map((p) => p.lat));
  const [w, e] = span(spots.map((p) => p.lon));
  const middle = { lat: (s + n) / 2, lon: (w + e) / 2 };
  // rounded, so the shaded ground saved for a place is found again
  const half = (v: number) => Math.round(v * 2) / 2;
  const centre = was && kmBetween(was, middle) < ANCHOR_KM ? was : { lat: half(middle.lat), lon: half(middle.lon) };
  const [x0, y0] = toKm(centre, w, n);
  const [x1, y1] = toKm(centre, e, s);
  const need = (Math.max(x1 - x0, y1 - y0) / 2) * FRAME_ROOM;
  const halfKm = MAP_STEPS_KM.find((k) => k >= need) ?? MAP_STEPS_KM[MAP_STEPS_KM.length - 1];
  // on a grid, so the map does not creep with every position
  const grid = halfKm / 8;
  const view = { x: Math.round((x0 + x1) / 2 / grid) * grid || 0, y: Math.round((y0 + y1) / 2 / grid) * grid || 0, halfKm };
  const planes = placed.map((a) => {
    const [x, y] = toKm(centre, a.lon, a.lat);
    return { icao: a.icao, name: aircraftName(a), x, y, heading: a.heading_deg, alarm: isAlarm(a), alt_ft: a.alt_ft, ground: a.on_ground === true, climb: climbOf(a) };
  });
  return { centre, view, planes };
}

/** Half the width of the map before the first plane: about how far an antenna indoors hears, km. */
const START_KM = 100;
/** The map before any plane has a position: round where the listener is, or was last. */
export function startFrame(at: Site, was: Site | null = null): PlaneFrame {
  const f = mapFrame([], [{ t: 0, la: at.lat, lo: at.lon }], was)!;
  return { ...f, view: { ...f.view, halfKm: START_KM } };
}

/** With no plane this long, the antenna is worth a look, ms. */
export const LONG_WAIT_MS = 120_000;
/** What the list says while it is empty, by how long the radio has looked for planes. */
export function waitSay(ms: number): { head: string; text: string } {
  if (ms < LONG_WAIT_MS) return { head: `Listening for planes, ${Math.max(0, Math.floor(ms / 1000))} s`, text: 'Each plane sends its position about twice a second, so one in reach shows up fast.' };
  const min = Math.floor(ms / 60_000);
  return { head: `No plane in ${min < 60 ? `${min} minutes` : min < 120 ? 'an hour' : `${Math.floor(min / 60)} hours`}`, text: 'Planes send on 1090 MHz, which walls block. Try the antenna by a window.' };
}

/** How long ago a plane was last heard, up to days. */
export function heardAgo(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 48 * 60) return `${Math.floor(min / 60)} h ago`;
  return `${Math.floor(min / 1440)} days ago`;
}

export const isAlarm = (a: Aircraft) => a.emergency !== null || a.advisory || a.alert || ['7500', '7600', '7700'].includes(a.squawk ?? '');

/** How long trails stay on the map after the last point, ms. */
export const TRAIL_KEEP_MS = 30 * 60 * 1000;
/** A new point goes on a trail only this far from the last, km: keeps the path short while an aircraft crawls. */
const TRAIL_STEP_KM = 0.3;

export type Trails = Record<string, TrackPoint[]>;

/** `trails` with each aircraft's current position added and old trails dropped; the same object when nothing changed. */
export function extendTrails(trails: Trails, list: Aircraft[], nowMs: number): Trails {
  let out = trails;
  const put = (icao: string, pts: TrackPoint[]) => {
    if (out === trails) out = { ...trails };
    out[icao] = pts;
  };
  for (const a of list) {
    if (a.lat === null || a.lon === null || (a.pos_age_s ?? Infinity) > STALE_POS_S) continue;
    const old = trails[a.icao] ?? [];
    const last = old[old.length - 1];
    if (last && kmBetween({ lat: last.la, lon: last.lo }, { lat: a.lat, lon: a.lon }) < TRAIL_STEP_KM) continue;
    put(a.icao, [...old, { t: nowMs, la: a.lat, lo: a.lon, ...(a.alt_ft !== null ? { a: a.alt_ft } : {}) }]);
  }
  for (const [icao, pts] of Object.entries(trails)) {
    const last = pts[pts.length - 1];
    if (!last || nowMs - last.t > TRAIL_KEEP_MS) {
      if (out === trails) out = { ...trails };
      delete out[icao];
    }
  }
  return out;
}

/** Trails fade to nothing over this long; the picked plane's stays for `TRAIL_KEEP_MS`. */
export const TRAIL_FADE_MS = 15 * 60 * 1000;
/** Fades move on this often, so a status that adds no point costs no drawing. */
const FADE_TICK_MS = 60 * 1000;
/** Lower to higher, a rainbow from red to purple, then pink (owner, 2026-12-29); the colours are `heightColours` in `theme.ts`. Red is also
 * alarm and yellow picked, so these go on trails and never on a plane. */
export const HEIGHT_BANDS = [
  { under: 2000, color: 'var(--height-1)' },
  { under: 5000, color: 'var(--height-2)' },
  { under: 10000, color: 'var(--height-3)' },
  { under: 20000, color: 'var(--height-4)' },
  { under: 30000, color: 'var(--height-5)' },
  { under: 35000, color: 'var(--height-6)' },
  { under: Infinity, color: 'var(--height-7)' },
];
/** What the legend says: "under 2,000", "5,000", "higher", in the chosen unit. */
export const bandWord = (b: HeightBand): string => (b === HEIGHT_BANDS[0] ? `under ${unit.heightEdge(b.under)}` : b.under === Infinity ? 'higher' : unit.heightEdge(b.under));
export type HeightBand = (typeof HEIGHT_BANDS)[number];

export function heightBand(ft: number | null | undefined): HeightBand | null {
  if (ft === null || ft === undefined) return null;
  return HEIGHT_BANDS.find((b) => ft < b.under)!;
}
export const heightColor = (ft: number | null | undefined): string => heightBand(ft)?.color ?? 'var(--fg-dim)';

/** A track as unbroken stretches, newest first, coloured by height and ageing to nothing over `fadeMs`. Without a fade it is a
 * past flight, as strong and as wide at both ends. */
export function trailRuns(pts: TrackPoint[], centre: Site, nowMs: number, fadeMs = TRAIL_FADE_MS, gapKm = 40): Run[] {
  const out: Run[] = [];
  let open: Run = [];
  const close = () => {
    if (open.length > 1) out.push(open);
    open = [];
  };
  for (let k = pts.length - 1; k >= 0; k--) {
    const p = pts[k];
    const age = Number.isFinite(fadeMs) ? Math.max(0, (nowMs - p.t) / fadeMs) : 0;
    if (age >= 1) break;
    const next = pts[k + 1];
    if (next && kmBetween({ lat: p.la, lon: p.lo }, { lat: next.la, lon: next.lo }) > gapKm) close();
    const [x, y] = toKm(centre, p.lo, p.la);
    // the stretch back from here has the height it was flown at when it ended
    open.push({ x, y, age, color: heightColor(p.a ?? pts[k - 1]?.a) });
  }
  close();
  return out;
}

const runMemo = new WeakMap<TrackPoint[], { key: string; runs: Run[] }>();
/** `trailRuns`, kept per track: every status asks for all of them and almost none have changed. */
export function trailRunsKept(pts: TrackPoint[], centre: Site, nowMs: number, fadeMs = TRAIL_FADE_MS): Run[] {
  const key = `${centre.lat},${centre.lon},${fadeMs},${Math.floor(nowMs / FADE_TICK_MS)}`;
  const old = runMemo.get(pts);
  if (old?.key === key) return old.runs;
  const runs = trailRuns(pts, centre, nowMs, fadeMs);
  runMemo.set(pts, { key, runs });
  return runs;
}

/** Trails for the planes on the map only: when a plane goes, so does its trail. The picked plane keeps its whole track. */
export function tracksToDraw(trails: Trails, planes: { icao: string }[], selected: string | null, centre: Site, nowMs: number): Record<string, Run[]> {
  const out: Record<string, Run[]> = {};
  for (const { icao } of planes) {
    const pts = trails[icao];
    if (pts) out[icao] = trailRunsKept(pts, centre, nowMs, icao === selected ? TRAIL_KEEP_MS : TRAIL_FADE_MS);
  }
  return out;
}

export interface Fact {
  label: string;
  value: string;
}

/** Everything known about an aircraft that the row does not already say; empty values left out. */
export function aircraftFacts(a: Aircraft): Fact[] {
  const hdg = (d: number | null) => (d === null ? '' : `${Math.round(d)}°`);
  const facts: [string, string][] = [
    ['Emergency', a.emergency ?? ''],
    ['Alert', a.advisory ? 'Collision-avoidance advisory' : a.alert ? 'Transponder alert' : ''],
    ['Registration', a.registration ?? ''],
    ['Country', a.country ?? ''],
    ['Type', categoryText(a.category)],
    ['Address', a.icao],
    ['Squawk', a.squawk ?? ''],
    ['State', a.on_ground === null ? '' : a.on_ground ? 'On the ground' : 'In the air'],
    ['Altitude', fmtAlt(a.alt_ft)],
    ['Satellite height', fmtAlt(a.gnss_alt_ft)],
    [a.airspeed ? 'Airspeed' : 'Ground speed', a.speed_kt !== null ? unit.speedWhole(a.speed_kt) : ''],
    [a.airspeed ? 'Heading' : 'Track', hdg(a.heading_deg)],
    ['Climb', fmtClimb(a.vrate_fpm)],
    ['Position', a.lat !== null && a.lon !== null ? `${a.lat.toFixed(4)}, ${a.lon.toFixed(4)}` : ''],
    ['Selected altitude', a.selected_alt_ft !== null ? `${fmtAlt(a.selected_alt_ft)}${a.selected_alt_fms ? ' (flight computer)' : ''}` : ''],
    ['Selected heading', hdg(a.selected_heading_deg)],
    ['Altimeter', a.baro_hpa !== null ? `${a.baro_hpa.toFixed(1)} hPa` : ''],
    ['Modes', a.modes.join(', ')],
    ['ADS-B', a.broadcasting ? (a.adsb_version !== null ? `Version ${a.adsb_version}` : 'Broadcasting') : 'Radar replies only'],
    ['Heard', `${a.messages.toLocaleString('en-US')} messages · ${a.snr_db.toFixed(0)} dB`],
  ];
  return facts.filter((f) => f[1]).map(([label, value]) => ({ label, value }));
}

/** Why a plane is not on the map: its position is still to come, or it only answers radar and will never send one. */
export const noPlaceSay = (a: Pick<Aircraft, 'broadcasting'>) => (a.broadcasting ? 'no location yet' : 'answers radar only, no ADS-B');

export const flightName = (f: Flight) => f.callsign ?? f.registration ?? f.icao;

/** Type, top altitude, length and messages of a logged flight. */
export function flightLine(f: Flight): string {
  const mins = Math.round((f.last_ms - f.first_ms) / 60000);
  return [
    categoryText(f.category),
    f.emergency ?? '',
    f.max_alt_ft !== null ? `up to ${fmtAlt(f.max_alt_ft)}` : '',
    f.points ? `${mins} min` : 'no position',
    f.messages ? `${f.messages} message${f.messages === 1 ? '' : 's'}` : '',
  ].filter(Boolean).join(' · ');
}

/** Flights whose names, type, squawk or country hold every word of `query`. */
export function filterFlights(list: Flight[], query: string): Flight[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter((f) => {
    const hay = [f.icao, f.callsign, f.registration, f.country, f.category, f.squawk, f.emergency].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export interface FlightDay {
  day: string;
  flights: Flight[];
}

/** Flights (newest first) under their local day: "Today", "Yesterday", else the date. */
export function flightDays(list: Flight[], nowMs: number): FlightDay[] {
  const key = (ms: number) => new Date(ms).toDateString();
  const today = key(nowMs);
  const yesterday = key(nowMs - 86_400_000);
  const out: FlightDay[] = [];
  for (const f of list) {
    const k = key(f.last_ms);
    const day = k === today ? 'Today' : k === yesterday ? 'Yesterday' : new Date(f.last_ms).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    const last = out[out.length - 1];
    if (last?.day === day) last.flights.push(f);
    else out.push({ day, flights: [f] });
  }
  return out;
}
