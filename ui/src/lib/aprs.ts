// Ham stations heard on 144.390 MHz (APRS): what each symbol is, the words for a row, and how the list is grouped.
import type { AprsStation, AprsWeather } from './api';
import { compassLetters } from './radio';
import { bearing, KM_PER_MI, KM_PER_NM, milesWord, type Point } from './ships';
import { toKm } from './terrain';

export const APRS_HZ = 144_390_000;
/** The engine's `aprs::CENTER_HZ`: off the channel, so the dongle's own spike is not on it. */
export const APRS_CENTRE_HZ = 144_700_000;
export const NO_STATIONS: AprsStation[] = [];

export type Sort = 'road' | 'foot' | 'air' | 'water' | 'weather' | 'relay' | 'home' | 'other';
export const SORT: Record<Sort, { word: string; icon: string; colour: string }> = {
  road: { word: 'Vehicle', icon: 'truck', colour: 'var(--orange)' },
  foot: { word: 'On foot', icon: 'users', colour: 'var(--orange)' },
  air: { word: 'In the air', icon: 'plane', colour: 'var(--magenta)' },
  water: { word: 'Boat', icon: 'ship', colour: 'var(--cyan)' },
  weather: { word: 'Weather station', icon: 'therm', colour: 'var(--blue)' },
  relay: { word: 'Relay', icon: 'tower', colour: 'var(--green)' },
  home: { word: 'Home station', icon: 'home', colour: 'var(--yellow)' },
  other: { word: 'Station', icon: 'pin', colour: 'var(--fg-bright)' },
};

/** Symbol codes by sort: these mean the same in the second table and under a letter laid over them. */
const BOTH: Partial<Record<Sort, string>> = { road: '>kuv', water: 's', weather: '_', relay: '#&', home: '-' };
/** Codes with this meaning in the first table only. */
const FIRST: Partial<Record<Sort, string>> = { road: 'j<bURPfa=', foot: '[', air: "O'^Xg", water: 'Y', relay: 'r' };

export function sortOf(symbol: string | null): Sort {
  if (!symbol) return 'other';
  const [table, code] = symbol;
  const has = (m: Partial<Record<Sort, string>>) => (Object.keys(m) as Sort[]).find((k) => m[k]!.includes(code));
  return has(BOTH) ?? (table === '/' ? has(FIRST) : undefined) ?? 'other';
}
export const iconOf = (s: AprsStation): string => (s.symbol === '/O' ? 'balloon' : SORT[sortOf(s.symbol)].icon);

const MOVING_KN = 1;
export const isMoving = (s: AprsStation): boolean => (s.speed_kn ?? 0) >= MOVING_KN;

/** The short line under a name: what it is doing, else what it is. */
export function doing(s: AprsStation): string {
  if (s.weather) return weatherLine(s.weather) || SORT.weather.word;
  const parts = [SORT[sortOf(s.symbol)].word];
  if (isMoving(s)) parts.push(`${Math.round((s.speed_kn! * KM_PER_NM) / KM_PER_MI)} mph${s.course === null ? '' : ` ${compassLetters(s.course)}`}`);
  if (s.alt_ft !== null && sortOf(s.symbol) === 'air') parts.push(altitude(s.alt_ft));
  return parts.join(' · ');
}
export const altitude = (ft: number): string => `${Math.round(ft).toLocaleString('en-US')} ft`;

/** Temperature and wind, for a row. */
export function weatherLine(w: AprsWeather): string {
  const out: string[] = [];
  if (w.temp_f !== null) out.push(`${Math.round(w.temp_f)} °F`);
  if (w.wind_mph !== null) out.push(w.wind_mph < 1 ? 'calm' : `wind ${Math.round(w.wind_mph)} mph${w.wind_deg === null ? '' : ` from ${compassLetters(w.wind_deg)}`}`);
  return out.join(' · ');
}

/** What an open row tells beyond its line. */
export function facts(s: AprsStation): [string, string][] {
  const out: [string, string][] = [];
  const w = s.weather;
  if (w?.gust_mph) out.push(['Gusts', `${Math.round(w.gust_mph)} mph`]);
  if (w && w.humidity !== null) out.push(['Humidity', `${Math.round(w.humidity)}%`]);
  if (w && w.pressure_mb !== null) out.push(['Pressure', `${w.pressure_mb.toFixed(1)} mb`]);
  if (w?.rain_in) out.push(['Rain, last hour', `${w.rain_in.toFixed(2)} in`]);
  if (s.alt_ft !== null) out.push(['Altitude', altitude(s.alt_ft)]);
  if (s.comment) out.push(['Says', s.comment]);
  if (s.status) out.push(['Status', s.status]);
  if (s.message) out.push([`To ${s.message[0]}`, s.message[1]]);
  if (s.by) out.push(['Put there by', s.by]);
  out.push(['Heard', `${viaWord(s)} · ${s.heard} time${s.heard === 1 ? '' : 's'}`]);
  return out;
}
export function viaWord(s: AprsStation): string {
  const named = s.via.filter(Boolean);
  return !s.via.length ? 'straight from it' : named.length ? `through ${named.join(', ')}` : 'through a relay';
}
/** The page about a callsign; an object's name has none. */
export const aprsPage = (s: AprsStation): string => `https://aprs.fi/info/a/${encodeURIComponent(s.by ?? s.name)}`;

export interface AprsRow {
  s: AprsStation;
  km: number | null;
  /** where it is, from the listener: "12 mi NW" */
  where: string | null;
}
export interface AprsGroup {
  title: string;
  rows: AprsRow[];
}
/** Nearest first inside each group; without a place to measure from, by name. */
export function aprsGroups(list: AprsStation[], site: Point | null): AprsGroup[] {
  const rows = list.map((s): AprsRow => {
    if (!site || s.lat === null || s.lon === null) return { s, km: null, where: null };
    const to = { lat: s.lat, lon: s.lon };
    const km = Math.hypot(...toKm(site, to.lon, to.lat));
    return { s, km, where: `${milesWord(km)} ${compassLetters(bearing(site, to))}` };
  });
  rows.sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity) || a.s.name.localeCompare(b.s.name));
  const group = (r: AprsRow) => (r.s.lat === null ? 'No position yet' : isMoving(r.s) ? 'On the move' : r.s.weather ? 'Weather' : sortOf(r.s.symbol) === 'relay' ? 'Relays' : 'Staying put');
  return ['On the move', 'Weather', 'Staying put', 'Relays', 'No position yet'].map((title) => ({ title, rows: rows.filter((r) => group(r) === title) })).filter((g) => g.rows.length);
}

/** What is going on, for the top bar. */
export function aprsSay(count: number, listening: boolean): string {
  if (!listening) return 'The APRS channel is out of view';
  return count ? `${count} station${count === 1 ? '' : 's'} heard` : 'Listening for stations';
}
