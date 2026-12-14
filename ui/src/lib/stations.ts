import type { AmStation, FmStation, Rds } from './api';
import { fmChannel, rdsName, type Signal } from './radio';
import { NEAREST_KM, type RepeaterPoint } from './repeaters';
import type { MapLimits } from './mapview';
import type { RimPoint } from './rim';

/** A station heard on a band, remembered across runs so the band strip can show the whole band. */
export interface Heard {
  hz: number;
  /** Last time it was heard, ms since the epoch. */
  at: number;
  snrDb: number;
  name?: string;
  /** What the station says it plays (RDS programme type): News, Classical. */
  type?: string;
  /** Last seen with HD Radio sidebands, or not. */
  hd?: boolean;
}

/** A station not heard for this long drops off the strip. */
export const MAX_AGE_MS = 30 * 24 * 3600 * 1000;
/** A station still on air is re-stamped at most this often, so storage isn't written per status. */
export const TOUCH_MS = 60_000;
/** How far off an FM channel a signal may sit and still be that station (the engine already drops HD sidebands). */
const GRID_SLACK_HZ = 20_000;
/** Weaker than this is noise on the strip. */
export const MIN_SNR_DB = 6;

/**
 * Records FM stations among `signals` in `list`. Returns `list` itself when nothing is worth storing,
 * so the caller writes only on change.
 */
export function noteHeard(list: Heard[], signals: { hz: number; snr_db: number; hd?: boolean | null }[], names: Map<number, Rds>, now: number): Heard[] {
  let changed = false;
  const next = list.filter((h) => now - h.at <= MAX_AGE_MS);
  if (next.length !== list.length) changed = true;
  for (const s of signals) {
    const ch = fmChannel(s.hz);
    if (Math.abs(s.hz - ch) > GRID_SLACK_HZ || s.snr_db < MIN_SNR_DB) continue;
    const r = names.get(ch);
    const name = (r && rdsName(r)) ?? undefined;
    const type = r?.pty ?? undefined;
    const i = next.findIndex((h) => h.hz === ch);
    const old = i >= 0 ? next[i] : undefined;
    if (old && now - old.at < TOUCH_MS && (!name || name === old.name) && (!type || type === old.type) && (s.hd == null || old.hd !== undefined)) continue;
    next[i >= 0 ? i : next.length] = { hz: ch, at: now, snrDb: Math.round(s.snr_db), name: name ?? old?.name, type: type ?? old?.type, hd: s.hd ?? old?.hd };
    changed = true;
  }
  return changed ? next.sort((a, b) => a.hz - b.hz) : list;
}

/** A channel grid below the tuner: where its stations sit and how far off one may be heard. */
export interface Grid {
  lo: number;
  hi: number;
  /** Channel spacing: 10 kHz on AM, 5 kHz on shortwave. */
  step: number;
  slack: number;
}

export const AM_GRID: Omit<Grid, 'lo' | 'hi'> = { step: 10_000, slack: 3_000 };
export const SW_GRID: Omit<Grid, 'lo' | 'hi'> = { step: 5_000, slack: 1_500 };

/**
 * Narrower than this is a bare carrier, not a station: the dongle's clock spurs in direct sampling
 * measured 1.2–4.7 kHz (2026-11-06), an AM station's sidebands reach 5 kHz either side.
 */
export const MIN_AM_WIDTH_HZ = 5_000;
/** Wider than this is noise: the power-supply humps on the whip read 60–100 kHz wide at 9.7 and 10.9 MHz (2026-11-06). */
export const MAX_AM_WIDTH_HZ = 20_000;
/** Weaker than this a carrier below the tuner is noise more often than a station: the humps' pieces read 8–11 dB. */
export const MIN_CARRIER_SNR_DB = 12;

/**
 * Records AM and shortwave stations among `signals` in `list`, on the band's channel grid. No names: nothing
 * below the tuner sends one. Returns `list` itself when nothing is worth storing.
 */
export function noteCarriers(list: Heard[], signals: { hz: number; snr_db: number; width_hz: number }[], grid: Grid, now: number): Heard[] {
  let changed = false;
  const next = list.filter((h) => now - h.at <= MAX_AGE_MS);
  if (next.length !== list.length) changed = true;
  for (const s of signals) {
    if (s.hz < grid.lo || s.hz > grid.hi || s.snr_db < MIN_CARRIER_SNR_DB || s.width_hz < MIN_AM_WIDTH_HZ || s.width_hz > MAX_AM_WIDTH_HZ) continue;
    const ch = Math.round(s.hz / grid.step) * grid.step;
    if (Math.abs(s.hz - ch) > grid.slack) continue;
    const i = next.findIndex((h) => h.hz === ch);
    const old = i >= 0 ? next[i] : undefined;
    if (old && now - old.at < TOUCH_MS) continue;
    next[i >= 0 ? i : next.length] = { hz: ch, at: now, snrDb: Math.round(s.snr_db) };
    changed = true;
  }
  return changed ? next.sort((a, b) => a.hz - b.hz) : list;
}

/** The AM channel `hz` is on, or none when it sits between channels. */
const amChannel = (hz: number) => {
  const ch = Math.round(hz / AM_GRID.step) * AM_GRID.step;
  return Math.abs(hz - ch) <= AM_GRID.slack ? ch : null;
};

/**
 * Who is on an AM channel from here: the nearest station in reach by day, else the nearest clear-channel one heard
 * after dark. Several stations share each channel across the country, so a far one is never guessed.
 */
export function amStationAt(list: { hz: number; call: string; city: string; km: number; in_reach: boolean; at_night: boolean }[], hz: number) {
  const ch = amChannel(hz);
  if (ch === null) return undefined;
  const on = list.filter((s) => s.hz === ch);
  return on.find((s) => s.in_reach) ?? on.find((s) => s.at_night);
}

/** An AM station as a card or the top bar names it. */
export const amName = (s: { call: string; city: string }) => `${s.call} ${s.city}`;

/** AM signals named from the list, the way `withHeard` names FM ones. */
export function withAmNames<T extends Signal>(signals: T[], nameAt: (hz: number) => string | undefined): T[] {
  return signals.map((sig) => {
    const name = nameAt(sig.hz);
    // a bookmark or a named channel says more than the list; an AM label is the band's name otherwise
    if (!name || sig.saved || sig.channelHz !== undefined) return sig;
    return { ...sig, title: `${name} ${Math.round(sig.hz / 1e4) * 10}`, byFreq: false };
  });
}

/** The AM strip's stations: those heard, named from the list, then those the list puts in reach, not yet heard. */
export function amStripStations(list: { hz: number; call: string; city: string; km: number; in_reach: boolean; at_night: boolean }[], heard: Heard[]): Heard[] {
  const out: Heard[] = heard.map((h) => {
    const s = amStationAt(list, h.hz);
    return s ? { ...h, name: amName(s) } : h;
  });
  for (const s of list) {
    if (!s.in_reach || out.some((h) => h.hz === s.hz)) continue;
    out.push({ hz: s.hz, at: 0, snrDb: 0, name: amName(s) });
  }
  return out.sort((a, b) => a.hz - b.hz);
}

/** What a remembered station plays, for the channel `hz` is on. */
export function heardType(list: Heard[], hz: number): string | undefined {
  return list.find((h) => h.hz === fmChannel(hz))?.type;
}

/** A remembered station's name, for the channel `hz` is on. */
export function heardName(list: Heard[], hz: number): string | undefined {
  return list.find((h) => h.hz === fmChannel(hz))?.name;
}

/** Names FM signals still known only by frequency from earlier runs, until RDS comes in this run. */
export function withHeard<T extends Signal>(signals: T[], nameAt: (hz: number) => string | undefined): T[] {
  return signals.map((sig) => {
    const name = nameAt(sig.hz);
    if (!name || sig.saved || !sig.byFreq) return sig;
    return { ...sig, title: `${name} ${(fmChannel(sig.hz) / 1e6).toFixed(1)}`, byFreq: false };
  });
}

/** Stronger than this, a signal on an FM channel with no station on the list is still worth a row. */
export const LISTED_SNR_DB = 15;
const isChannel = (hz: number) => Math.round(hz / 100_000) % 2 === 1;

/**
 * The station on each channel near here. One the radio has named wins (a station past its guessed reach needs that
 * to list at all), else the nearest in reach. `stations` comes nearest first. Memory is keyed by channel and knows
 * nothing of where it was heard, so a name the list does not hold on that channel is ignored.
 */
export function localStations(stations: FmStation[], heard: Heard[], names: Map<number, Rds>): Map<number, FmStation> {
  const out = new Map<number, FmStation>();
  for (const s of stations) if (s.in_reach && !out.has(s.hz)) out.set(s.hz, s);
  for (const s of stations) {
    const r = names.get(s.hz);
    if ((r && rdsName(r) === s.call) || heardName(heard, s.hz) === s.call) out.set(s.hz, s);
  }
  return out;
}

/** A channel's name: the list's when there is a list, else what memory holds. */
export function localName(hasList: boolean, local: Map<number, FmStation>, heard: Heard[], hz: number): string | undefined {
  return hasList ? local.get(fmChannel(hz))?.call : heardName(heard, hz);
}

/** What a channel plays, from memory, when memory is of this station. */
export function localType(hasList: boolean, local: Map<number, FmStation>, heard: Heard[], hz: number): string | undefined {
  const h = heard.find((x) => x.hz === fmChannel(hz));
  if (!hasList) return h?.type;
  return h?.name && h.name === local.get(fmChannel(hz))?.call ? h.type : undefined;
}

export interface DialRow {
  hz: number;
  title: string;
  city?: string;
  type?: string;
  hd: boolean;
  /** Live inside the capture, else the last reading; null when nothing was heard of it here. */
  snrDb: number | null;
  onAir: boolean;
}

/** One row per station on the dial. `since`: when this run started; older readings without a matching name may be from elsewhere. */
export function dialRows(hasList: boolean, local: Map<number, FmStation>, heard: Heard[], signals: { hz: number; snr_db: number; hd?: boolean | null }[], names: Map<number, Rds>, since: number): DialRow[] {
  const live = new Map<number, { snr_db: number; hd?: boolean | null }>();
  for (const s of signals) {
    const ch = fmChannel(s.hz);
    if (Math.abs(s.hz - ch) <= GRID_SLACK_HZ && s.snr_db >= MIN_SNR_DB) live.set(ch, s);
  }
  const channels = new Set<number>(local.keys());
  for (const [ch, s] of live) if (isChannel(ch) && (s.snr_db >= LISTED_SNR_DB || names.has(ch))) channels.add(ch);
  if (!hasList) for (const h of heard) if (isChannel(h.hz) && (h.name || h.snrDb >= LISTED_SNR_DB)) channels.add(h.hz);
  // runs on every status, across every station: one lookup each, not a search of the list
  const memory = new Map(heard.map((h) => [h.hz, h]));
  const rows = [...channels].map((hz): DialRow => {
    const st = local.get(hz);
    const r = names.get(hz);
    const h = memory.get(hz);
    const s = live.get(hz);
    const mine = !!h && (!hasList || h.at >= since || (!!st && h.name === st.call));
    const name = (r && rdsName(r)) ?? (hasList ? st?.call : h?.name);
    // what it plays, from memory only when memory is of this station; same rule as `localType`
    const memoryType = !hasList || (h?.name && h.name === st?.call) ? h?.type : undefined;
    return {
      hz,
      title: name ?? `FM ${(hz / 1e6).toFixed(1)}`,
      city: st?.city,
      type: r?.pty ?? memoryType,
      hd: s?.hd ?? (mine ? h!.hd : undefined) ?? false,
      snrDb: s ? Math.round(s.snr_db) : mine ? h!.snrDb : null,
      onAir: !!s,
    };
  });
  return rows.sort((a, b) => a.hz - b.hz);
}

export type DialSort = 'freq' | 'type' | 'city' | 'call' | 'signal';
/** Sorting by signal uses a held reading per station: it follows the live one only once that has moved this far, so a row stays put while its reading wanders. */
export const HOLD_DB = 3;

/** The held readings for `rows`, from `held` (the last call's): a station's moves to its live reading only past `hold` dB, and a new station starts at it. */
export function holdSignals(held: Map<number, number | null>, rows: DialRow[], hold = HOLD_DB): Map<number, number | null> {
  const next = new Map<number, number | null>();
  for (const r of rows) {
    const was = held.get(r.hz);
    const keep = was !== undefined && was !== null && r.snrDb !== null && Math.abs(r.snrDb - was) < hold;
    next.set(r.hz, keep ? was : r.snrDb);
  }
  return next;
}
/** How a column sorts when first clicked: strongest first, everything else from the top of the alphabet or dial. */
export const firstDesc = (key: DialSort) => key === 'signal';

/** A copy of `rows` by that column. Rows with nothing in it stay last either way; ties go by frequency. Signal goes by `held` (`holdSignals`), else the live reading. */
export function sortDial(rows: DialRow[], key: DialSort, desc: boolean, held?: Map<number, number | null>): DialRow[] {
  const sign = desc ? -1 : 1;
  const db = (r: DialRow) => held?.get(r.hz) ?? r.snrDb;
  const missing = (r: DialRow) => (key === 'signal' ? db(r) === null : key === 'city' ? !r.city : key === 'type' ? !r.type : false);
  const word = (r: DialRow) => (key === 'city' ? (r.city ?? '') : key === 'type' ? (r.type ?? '') : r.title);
  const by = (a: DialRow, b: DialRow) => {
    if (key === 'freq') return a.hz - b.hz;
    if (key === 'signal') return (db(a) ?? 0) - (db(b) ?? 0);
    return word(a).localeCompare(word(b));
  };
  return [...rows].sort((a, b) => Number(missing(a)) - Number(missing(b)) || sign * by(a, b) || a.hz - b.hz);
}

export interface Tick {
  hz: number;
  title: string;
  /** Heard since the app started; older ones are from earlier runs and may be gone. */
  fresh: boolean;
  /** 0–1, for the tick's height. */
  strength: number;
  saved: boolean;
}

/** Bands drawn whole above the waterfall (`BandStrip.svelte`): FM, and the two broadcast bands below the tuner. */
export const STRIP_BANDS = ['fm', 'am', 'sw'];

/** AM channels are 10 kHz apart: two names merge only on the same channel. */
export const AM_SLACK_HZ = 4_000;

/** A tick's frequency as the band prints it: tenths on FM, kHz precision below 30 MHz. */
const tickMHz = (hz: number) => (hz / 1e6).toFixed(hz < 30e6 ? 3 : 1);

/** Strip ticks: remembered stations plus bookmarks in the band; a bookmark within `slackHz` of a station merges into it. */
export function stripTicks(heard: Heard[], saved: { mhz: number; name: string }[], since: number, lo: number, hi: number, slackHz = GRID_SLACK_HZ): Tick[] {
  const ticks: Tick[] = heard
    .filter((h) => h.hz >= lo && h.hz <= hi)
    .map((h) => ({ hz: h.hz, title: `${tickMHz(h.hz)}${h.name ? ' ' + h.name : ''}`, fresh: h.at >= since, strength: Math.min(1, Math.max(0, h.snrDb / 40)), saved: false }));
  for (const s of saved) {
    const hz = s.mhz * 1e6;
    if (hz < lo || hz > hi) continue;
    const t = ticks.find((t) => Math.abs(t.hz - hz) < slackHz);
    if (t) {
      t.saved = true;
      t.title = `${tickMHz(t.hz)} ${s.name}`;
    } else ticks.push({ hz, title: `${tickMHz(hz)} ${s.name}`, fresh: false, strength: 0.3, saved: true });
  }
  return ticks.sort((a, b) => a.hz - b.hz);
}

/** A click this close to a tick picks it. */
export const TICK_HIT_PX = 8;

/** The tick a click at `hz` lands on, if any. */
export function pickTick(ticks: Tick[], hz: number, hzPerPx: number): Tick | null {
  let best: Tick | null = null;
  for (const t of ticks) if (Math.abs(t.hz - hz) <= TICK_HIT_PX * hzPerPx && (!best || Math.abs(t.hz - hz) < Math.abs(best.hz - hz))) best = t;
  return best;
}

/** Scale labels: the smallest round MHz step at least `minPx` apart. */
export function stripLabels(lo: number, hi: number, width: number, minPx = 70): number[] {
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100].map((m) => m * 1e6);
  const step = steps.find((s) => (s / (hi - lo)) * width >= minPx) ?? steps[steps.length - 1];
  const out: number[] = [];
  for (let f = Math.ceil(lo / step) * step; f <= hi; f += step) out.push(f);
  return out;
}

/** The FM station map at its widest, km from the listener to the top edge: a big station carries about 100 km. */
export const STATION_WIDEST_KM = 120;
export const STATION_LIMITS: MapLimits = { nearestKm: NEAREST_KM, widestKm: STATION_WIDEST_KM };

/** The AM map's widest view, km from the centre to the top: the daytime reach of the strongest stations, 30 km × √50 kW. */
export const AM_WIDEST_KM = 250;
export const AM_LIMITS: MapLimits = { nearestKm: NEAREST_KM, widestKm: AM_WIDEST_KM };
/** An AM station as the map and its list name it. */
export const amId = (s: { call: string; hz: number }) => `${s.call}@${s.hz}`;
/** Heard after dark from too far for the map: an arrow on its edge, and a row under "After dark". */
export const amFar = (s: AmStation) => s.at_night && !s.in_reach && s.km > AM_WIDEST_KM;

/** The AM stations the map draws, nearest first: all but the far night ones. Green is a daytime reach. */
export function amPoints(list: AmStation[], site: { lat: number; lon: number }): RepeaterPoint[] {
  return list.filter((s) => !amFar(s)).map((s) => ({ id: amId(s), hz: s.hz, call: s.call, city: s.city, ...kmFrom(s, site), km: s.km, reach: s.in_reach, digital: null }));
}

/** The far night stations as arrows on the map's edge, the strongest named first. */
export function amRim(list: AmStation[], site: { lat: number; lon: number }): RimPoint[] {
  return list.filter(amFar).map((s) => ({ id: amId(s), hz: s.hz, call: s.call, city: s.city, ...kmFrom(s, site), km: s.km, power: s.reach_km }));
}

/** km east and south of the listener, the maps' frame. */
function kmFrom(s: { lat: number; lon: number }, site: { lat: number; lon: number }) {
  const kmPerLat = (6371 * Math.PI) / 180;
  return { x: (s.lon - site.lon) * kmPerLat * Math.cos((site.lat * Math.PI) / 180), y: (site.lat - s.lat) * kmPerLat };
}

/**
 * The FCC's FM stations as map points, nearest first, in the repeater map's shape (km east and south of the listener).
 * In reach: the list's guess, or the station `localStations` picked for its channel, since the radio named it there.
 */
export function stationPoints(list: FmStation[], local: Map<number, FmStation>, site: { lat: number; lon: number }): RepeaterPoint[] {
  const kmPerLat = (6371 * Math.PI) / 180;
  const kmPerLon = kmPerLat * Math.cos((site.lat * Math.PI) / 180);
  return list
    .map((s) => ({
      id: `${s.call}@${s.hz}`,
      hz: s.hz,
      call: s.call,
      city: s.city,
      x: (s.lon - site.lon) * kmPerLon,
      y: (site.lat - s.lat) * kmPerLat,
      km: s.km,
      reach: s.in_reach || local.get(s.hz) === s,
      digital: null,
    }))
    .sort((a, b) => a.km - b.km);
}
