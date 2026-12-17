// Utility meters near the radio: the list the Meters screen shows, built from the messages the engine decodes.
import type { MeterMessage } from './api';

/** Where the capture sits to hear the most meters; `meters.rs` has the same. */
export const METERS_CENTRE_HZ = 912_600_000;
/** What a row's small timeline covers. */
export const TIMELINE_MS = 15 * 60_000;
/** A meter without a name leaves the list this long after its last message. */
export const FORGET_MS = 30 * 60_000;
/** Rows shown before the "more" line. */
export const FIRST_ROWS = 20;
export const NAME_MAX = 40;
const HOUR_MS = 3_600_000;
/** Hours of readings kept: a whole day and the hour before it. */
const KEEP_HOURS_MS = 26 * HOUR_MS;
/** A named meter heard again with the same reading is saved no more often than this. */
const SAVE_EVERY_MS = 5 * 60_000;

export type Kind = MeterMessage['kind'];
export interface Meter {
  number: number;
  kind: Kind;
  reading: number;
  /** Last message, Unix ms. */
  at: number;
  /** Messages of the last `TIMELINE_MS`: when, and how strong in dB. Oldest first. */
  msgs: [number, number][];
  /** First and last reading of each hour heard, by the hour's start in Unix ms. */
  hours: Record<number, [number, number]>;
}
/** What `state.json` keeps of a meter the user named. */
export interface NamedMeter {
  name: string;
  kind: Kind;
  reading: number;
  at: number;
  hours: Meter['hours'];
}
export type Named = Record<string, NamedMeter>;
export type Hidden = Record<string, { name: string; kind: Kind }>;
export type MeterMap = ReadonlyMap<number, Meter>;

export const KIND_NAME: Record<Kind, string> = { gas: 'Gas meter', water: 'Water meter', electric: 'Power meter', unknown: 'Meter' };
export const KIND_ICON: Record<Kind, string> = { gas: 'flame', water: 'drop', electric: 'zap', unknown: 'gauge' };

/** The start of the local hour `ms` is in. */
export const hourOf = (ms: number) => new Date(ms).setMinutes(0, 0, 0);

const keepHours = (hours: Meter['hours'], now: number) => Object.fromEntries(Object.entries(hours).filter(([h]) => now - +h < KEEP_HOURS_MS));

/** The meters named before, as the screen starts. */
export function startMeters(named: Named): MeterMap {
  return new Map(Object.entries(named).map(([n, m]) => [+n, { number: +n, kind: m.kind, reading: m.reading, at: m.at, msgs: [], hours: m.hours }]));
}

/** `map` with the messages it lacks added and unnamed meters not heard lately dropped; the same map when no message is new. */
export function mergeMeters(map: MeterMap, incoming: MeterMessage[], named: Named, now: number): MeterMap {
  const fresh = incoming.filter((m) => !map.get(m.number)?.msgs.some(([t]) => t === m.at_ms)).sort((a, b) => a.at_ms - b.at_ms);
  if (!fresh.length) return map;
  const out = new Map(map);
  for (const m of fresh) {
    const old = out.get(m.number);
    const hour = hourOf(m.at_ms);
    const hours = keepHours(old?.hours ?? {}, m.at_ms);
    hours[hour] = [hours[hour]?.[0] ?? m.reading, m.reading];
    const msgs = [...(old?.msgs ?? []).filter(([t]) => m.at_ms - t < TIMELINE_MS), [m.at_ms, m.snr_db] as [number, number]];
    out.set(m.number, { number: m.number, kind: m.kind, reading: m.reading, at: m.at_ms, msgs, hours });
  }
  for (const [n, m] of out) if (now - m.at >= FORGET_MS && !(n in named)) out.delete(n);
  return out;
}

/** `named` with new readings of the meters in it; the same object when nothing is worth saving. */
export function updateNamed(named: Named, map: MeterMap): Named {
  let out = named;
  for (const [n, was] of Object.entries(named)) {
    const m = map.get(+n);
    if (!m || (m.reading === was.reading && m.at - was.at < SAVE_EVERY_MS)) continue;
    if (out === named) out = { ...named };
    out[n] = keepNamed(m, was.name);
  }
  return out;
}

export const keepNamed = (m: Meter, name: string): NamedMeter => ({ name, kind: m.kind, reading: m.reading, at: m.at, hours: m.hours });

const strength = (m: Meter) => m.msgs.reduce((a, [, db]) => Math.max(a, db), 0);

/** Which rows the list shows, in order. `held` is the order to keep while a row is open, so nothing moves under the
 * field being typed in: meters it lacks go last. */
export interface Order {
  named: number[];
  others: number[];
}
export function orderMeters(map: MeterMap, named: Named, hidden: Hidden, held: Order | null = null): Order {
  const on = [...map.values()].filter((m) => !(m.number in hidden));
  if (held) {
    const had = new Set([...held.named, ...held.others]);
    const there = new Set(on.map((m) => m.number));
    const left = (list: number[]) => list.filter((n) => there.has(n));
    return { named: left(held.named), others: [...left(held.others), ...on.map((m) => m.number).filter((n) => !had.has(n))] };
  }
  const byName = (a: Meter, b: Meter) => named[a.number].name.localeCompare(named[b.number].name) || a.number - b.number;
  return {
    named: on.filter((m) => m.number in named).sort(byName).map((m) => m.number),
    others: on.filter((m) => !(m.number in named)).map((m) => ({ n: m.number, s: strength(m) })).sort((a, b) => b.s - a.s || a.n - b.n).map((m) => m.n),
  };
}

/** Units used in each of today's hours: a number, `null` when nothing was heard, `undefined` when it is still to come. */
export interface Day {
  hours: (number | null | undefined)[];
  units: number;
  /** When today's count starts, if not at midnight: the first hour heard. */
  since: number | null;
}
export function dayUse(m: Meter, now: number): Day {
  const d = new Date(now);
  const start = (h: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h).getTime();
  const hours: Day['hours'] = [];
  for (let h = 0; h < 24; h++) {
    const t = start(h);
    const e = m.hours[t];
    if (!e) {
      hours.push(t + HOUR_MS > now ? undefined : null);
      continue;
    }
    const before = m.hours[t - HOUR_MS];
    hours.push(Math.max(0, e[1] - (before ? before[1] : e[0])));
  }
  const today = Object.keys(m.hours).map(Number).filter((t) => t >= start(0) && t <= now).sort((a, b) => a - b);
  if (!today.length) return { hours, units: 0, since: null };
  const eve = m.hours[start(0) - HOUR_MS];
  const from = eve ? eve[1] : m.hours[today[0]][0];
  return { hours, units: Math.max(0, m.hours[today[today.length - 1]][1] - from), since: eve || today[0] === start(0) ? null : today[0] };
}

/** "3 units used today", or since when if Squelch was not listening at midnight. */
export function useSay(day: Day): string {
  if (day.hours.every((h) => h == null)) return 'Not heard today';
  const units = `${day.units} unit${day.units === 1 ? '' : 's'} used`;
  return day.since === null ? `${units} today` : `${units} since ${new Date(day.since).toLocaleTimeString([], { hour: 'numeric' })}`;
}

/** Weakest and strongest message a timeline bar tells apart, dB. */
const BAR_DB = [4, 17];
/** The timeline as one SVG path in a box `TIMELINE_MS / 1000` wide and 1 high: a bar per message, taller when stronger. */
export function timelinePath(msgs: Meter['msgs'], now: number): string {
  return msgs
    .filter(([t]) => now - t < TIMELINE_MS)
    .map(([t, db]) => {
      const k = Math.max(0, Math.min(1, (db - BAR_DB[0]) / (BAR_DB[1] - BAR_DB[0])));
      return `M${Math.round((TIMELINE_MS - Math.max(0, now - t)) / 1000)} 1V${(0.8 * (1 - k)).toFixed(2)}`;
    })
    .join('');
}

/** "just now", "20 s ago", "4 min ago", "3 h ago", "2 days ago". Seconds go by tens, so a list changes little. */
export function heardAgo(at: number, now: number): string {
  const s = Math.max(0, (now - at) / 1000);
  if (s < 10) return 'just now';
  if (s < 60) return `${Math.floor(s / 10) * 10} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86_400);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

/** "12 meters heard in the last 30 minutes". */
export function metersSay(map: MeterMap, now: number): string {
  const n = [...map.values()].filter((m) => now - m.at < FORGET_MS).length;
  return n ? `${n} meter${n === 1 ? '' : 's'} heard in the last ${FORGET_MS / 60_000} minutes` : 'Listening for meters';
}
