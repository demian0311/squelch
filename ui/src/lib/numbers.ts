// Number stations on Shortwave: what is on air and next from Priyom's calendar (fetched by `numbers.rs`), what is known
// about each station, how to tune it, and booking a recording. Issues "Number stations" (#51, #53), design
// https://claude.ai/artifact/F9ekcpAtNAmiZLC2SS8A4B option 1, owner's answers 2026-12-13.
import type { Mode, NumberEvent } from './api';
import { until } from './iss';
import { DONGLE_LO_MHZ, HF_TOP_MHZ, TUNER_LO_MHZ } from './radio';
import type { Slot } from './schedule';

/** The calendar has start times only; a station counts as on air this long after (Q1: most send 3–10 min). */
export const ON_AIR_MIN = 10;
/** The Next list's horizon and length. */
export const NEXT_HOURS = 24;
export const NEXT_MAX = 40;
/** Band-strip ticks and waterfall names: from this long before a start to the end of its on-air window. */
export const TICK_LEAD_MIN = 60;
/** The calendar's licence: shown wherever its data is. */
export const ATTRIBUTION = 'Schedule from priyom.org (CC BY-NC-SA 4.0)';
export const PRIYOM = 'https://priyom.org/number-stations';

export interface Site {
  name: string;
  lat: number;
  lon: number;
}
const MOSCOW = { name: 'Moscow', lat: 55.76, lon: 37.62 };
const ORENBURG = { name: 'Orenburg', lat: 51.77, lon: 55.1 };
const SMOLENSK = { name: 'Smolensk', lat: 54.78, lon: 32.04 };
const CHITA = { name: 'Chita', lat: 52.03, lon: 113.5 };
const KHABAROVSK = { name: 'Khabarovsk', lat: 48.48, lon: 135.08 };
const HAVANA = { name: 'Havana', lat: 23.11, lon: -82.37 };
// Priyom gives E11's site to the second: 52°25'46"N 20°52'53"E
const WARSAW = { name: 'near Warsaw', lat: 52.4294, lon: 20.8814 };
const TAIWAN = { name: 'Taiwan', lat: 23.7, lon: 121.0 };

export type Kind = 'voice' | 'morse' | 'data';

/** What is known about a station, in our own words, from its Priyom page (read 2026-12-13). */
export interface Facts {
  /** Its nickname among listeners. */
  name?: string;
  /** "Woman reading numbers in English". */
  voice?: string;
  kind: Kind;
  /** Whose it probably is, as Priyom attributes it. */
  country: string;
  /** Priyom's name for the operator that runs it and its sister stations. */
  operator?: string;
  sites: Site[];
  /** Priyom's page, under PRIYOM. */
  page?: string;
}

const R6 = 'Russian 6';
const R7 = 'Russian 7';
const P11 = 'Polish 11';
/** Every station in the calendar's first week seen (2026-12-13 to 12-19), keyed by Priyom's id without a variant letter. */
export const FACTS: Record<string, Facts> = {
  E06: { name: 'English Man', voice: 'Man reading numbers in English', kind: 'voice', country: 'Russia', operator: R6, sites: [MOSCOW, ORENBURG, SMOLENSK, CHITA], page: 'english/e06' },
  E07: { name: 'English Man', voice: 'Man reading numbers in English', kind: 'voice', country: 'Russia', operator: R7, sites: [MOSCOW], page: 'english/e07' },
  E11: { name: 'Oblique', voice: 'Woman reading numbers in English', kind: 'voice', country: 'Poland', operator: P11, sites: [WARSAW], page: 'english/e11' },
  S06: { name: 'Russian Man', voice: 'Man reading numbers in Russian', kind: 'voice', country: 'Russia', operator: R6, sites: [MOSCOW, ORENBURG, CHITA], page: 'slavic/s06' },
  S11A: { name: 'Cherta', voice: 'Woman reading numbers in Russian', kind: 'voice', country: 'Poland', operator: P11, sites: [WARSAW], page: 'slavic/s11a' },
  V07: { name: 'Spanish Lady', voice: 'Woman reading numbers in Spanish', kind: 'voice', country: 'Russia', operator: R7, sites: [KHABAROVSK], page: 'other/v07' },
  V13: { name: 'New Star Broadcasting Station', voice: 'Woman reading numbers in Mandarin', kind: 'voice', country: 'Taiwan', sites: [TAIWAN], page: 'other/v13' },
  M01: { kind: 'morse', country: 'Russia', sites: [], page: 'morse/m01' },
  M12: { kind: 'morse', country: 'Russia', operator: R7, sites: [MOSCOW, KHABAROVSK], page: 'morse/m12' },
  M14: { kind: 'morse', country: 'Russia', operator: R6, sites: [MOSCOW], page: 'morse/m14' },
  F01: { kind: 'data', country: 'Russia', sites: [MOSCOW, ORENBURG, CHITA, HAVANA], page: 'digital/f01' },
  F03: { kind: 'data', country: 'Poland', operator: P11, sites: [] },
  F06: { kind: 'data', country: 'Russia', operator: R6, sites: [MOSCOW, ORENBURG, CHITA, HAVANA], page: 'digital/f06' },
  F06A: { kind: 'data', country: 'Russia', operator: R6, sites: [MOSCOW, ORENBURG, CHITA], page: 'digital/f06a' },
  F07: { kind: 'data', country: 'Russia', sites: [MOSCOW], page: 'digital/f07' },
  P03: { kind: 'data', country: 'Poland', operator: P11, sites: [] },
  P07: { kind: 'data', country: 'Russia', sites: [], page: 'digital/p07' },
  XPA: { kind: 'data', country: 'Russia', operator: R7, sites: [MOSCOW], page: 'digital/xpa' },
  XPA2: { kind: 'data', country: 'Russia', operator: R7, sites: [MOSCOW], page: 'digital/xpa2' },
  XPB: { kind: 'data', country: 'Russia', operator: R7, sites: [MOSCOW], page: 'digital/xpb' },
};

/** A station's facts: its own id first, then without the variant letter ("P03i" → P03). */
export function factsOf(station: string): Facts | null {
  const id = station.toUpperCase();
  return FACTS[id] ?? FACTS[id.replace(/[A-Z]$/, '')] ?? null;
}

/** Priyom's page for a station, else its list of stations. */
export const pageOf = (station: string) => {
  const page = factsOf(station)?.page;
  return page ? `${PRIYOM}/${page}` : PRIYOM;
};

/** Data, not voice: the calendar's mode says so, or the station is known to send data. */
export function kindOf(e: NumberEvent): Kind {
  if (e.mode === 'CW') return 'morse';
  if (e.mode === 'RTTY') return 'data';
  return factsOf(e.station)?.kind ?? 'voice';
}

/** Whether this radio can tune it: 0.5–14.4 MHz by direct sampling, or the tuner from 24 MHz (Q2). */
export function inReach(khz: number | null): boolean {
  if (khz === null) return false;
  const mhz = khz / 1000;
  return (mhz >= DONGLE_LO_MHZ && mhz <= HF_TOP_MHZ) || mhz >= TUNER_LO_MHZ;
}

/** Morse is heard as a 700 Hz tone, data around 1 kHz: USB tuned that far below the listed carrier. */
export const CW_PITCH_HZ = 700;
export const DATA_OFFSET_HZ = 1000;

/** Where and how to tune an event: USB on the listed carrier (USB/AM carries one, so USB is clean), plain AM as AM. */
export function tuneOf(e: NumberEvent): { hz: number; mode: Mode } | null {
  if (e.khz === null) return null;
  const hz = Math.round(e.khz * 1000);
  if (e.mode === 'AM') return { hz, mode: 'am' };
  if (e.mode === 'CW') return { hz: hz - CW_PITCH_HZ, mode: 'usb' };
  if (e.mode === 'RTTY') return { hz: hz - DATA_OFFSET_HZ, mode: 'usb' };
  return { hz, mode: 'usb' };
}

export const onAirAt = (e: NumberEvent, now: number) => e.start <= now && now < e.start + ON_AIR_MIN * 60;

/** On air now (newest first) and the next ones within `NEXT_HOURS`, at most `NEXT_MAX`. Only what this radio can tune: searches without a frequency and 14.4–24 MHz are left out. */
export function numberRows(events: NumberEvent[], now: number): { onAir: NumberEvent[]; next: NumberEvent[] } {
  // the calendar can hold an event twice, and the rows are keyed by these three
  const known = [...new Map(events.filter((e) => inReach(e.khz)).map((e) => [`${e.station} ${e.start} ${e.khz}`, e])).values()];
  return {
    onAir: known.filter((e) => onAirAt(e, now)).sort((a, b) => b.start - a.start),
    next: known.filter((e) => e.start > now && e.start <= now + NEXT_HOURS * 3600).slice(0, NEXT_MAX),
  };
}

const hhmm = (t: number) => new Date(t * 1000).toISOString().slice(11, 16);
const mhzText = (khz: number) => (khz / 1000).toFixed(3).replace(/\.?0+$/, '');

/** How often the calendar has a station from now on, in this radio's reach: "Due 14 times in 3 days · 04:00–22:30 UTC · 4.6–9.2 MHz". */
export function dueLine(events: NumberEvent[], station: string, now: number): string {
  const due = events.filter((e) => e.station === station && inReach(e.khz) && e.start + ON_AIR_MIN * 60 > now);
  if (!due.length) return 'Nothing more in the calendar';
  const days = Math.max(1, Math.ceil((due[due.length - 1].start - now) / 86_400));
  const times = due.map((e) => hhmm(e.start)).sort();
  const khz = due.map((e) => e.khz!);
  const lo = Math.min(...khz);
  const hi = Math.max(...khz);
  const span = times[0] === times[times.length - 1] ? `${times[0]} UTC` : `${times[0]}–${times[times.length - 1]} UTC`;
  const freq = lo === hi ? `${mhzText(lo)} MHz` : `${mhzText(lo)}–${mhzText(hi)} MHz`;
  return `Due ${due.length === 1 ? 'once' : `${due.length} times`} in ${days} day${days === 1 ? '' : 's'} · ${span} · ${freq}`;
}

/** "[Target: Pacific]" → "Aimed at the Pacific"; other notes as written, brackets off. */
export function noteText(note: string): string {
  return note
    .replace(/\[Target:\s*([^\]]+)\]/g, (_, t: string) => `Aimed at ${/^(Pacific|Caribbean|Middle East)$/.test(t.trim()) ? 'the ' : ''}${t.trim()}`)
    .replace(/[[\]()]/g, '')
    .trim();
}

/** The station's own words: "Oblique · Woman reading numbers in English" or "Morse code" or "Data, no voice". */
export function whatLine(e: NumberEvent): string {
  const f = factsOf(e.station);
  const kind = kindOf(e);
  const what = kind === 'morse' ? 'Morse code' : kind === 'data' ? 'Data, no voice' : (f?.voice ?? 'Voice');
  return f?.name ? `${f.name} · ${what}` : what;
}

/** "Probably Russia · Russian 6 · from Moscow, Orenburg or Chita"; "Not in the app's table" for a new station. */
export function whoLine(station: string): string {
  const f = factsOf(station);
  if (!f) return 'Not in the app’s table: see Priyom';
  const sites = f.sites.map((s) => s.name);
  const from = sites.length ? ` · from ${sites.length === 1 ? sites[0] : `${sites.slice(0, -1).join(', ')} or ${sites[sites.length - 1]}`}` : '';
  return `Probably ${f.country}${f.operator ? ` · ${f.operator}` : ''}${from}`;
}

/** Names for the waterfall and the band strip: every event on air, or starting within `TICK_LEAD_MIN`, in reach. */
export function numberNames(events: NumberEvent[], now: number): { mhz: number; name: string; mode: Mode }[] {
  const out: { mhz: number; name: string; mode: Mode }[] = [];
  for (const e of events) {
    const t = tuneOf(e);
    if (!t || !inReach(e.khz) || e.start > now + TICK_LEAD_MIN * 60 || e.start + ON_AIR_MIN * 60 <= now) continue;
    if (out.some((o) => Math.abs(o.mhz * 1e6 - t.hz) < 500)) continue;
    out.push({ mhz: t.hz / 1e6, name: `${e.station} number station`, mode: t.mode });
  }
  return out;
}

// ── recording ─────────────────────────────────

/** A booking's name in schedule.toml ends with this, so it is told from any other slot. */
export const BOOK_SUFFIX = ' number station';
/** A booking starts this long before the listed start, on a whole minute, and runs past the on-air window. */
export const EARLY_SECS = 60;

const two = (n: number) => String(n).padStart(2, '0');

/** The one-off record slot for an event, in local time. */
export function bookingFor(e: NumberEvent, id: string): Slot | null {
  const t = tuneOf(e);
  if (!t) return null;
  const start = Math.floor((e.start - EARLY_SECS) / 60) * 60;
  const d = new Date(start * 1000);
  return {
    id,
    name: `${e.station}${BOOK_SUFFIX}`,
    mhz: t.hz / 1e6,
    mode: t.mode,
    times: [`${two(d.getHours())}:${two(d.getMinutes())}`],
    days: [],
    date: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`,
    week: null,
    minutes: Math.ceil((e.start + ON_AIR_MIN * 60 - start) / 60),
    action: 'record',
    go_back: true,
  };
}

/** The slot already booked for an event: same name, frequency, date and time. */
export function bookedFor(slots: Slot[], e: NumberEvent): Slot | undefined {
  const want = bookingFor(e, '');
  if (!want) return undefined;
  return slots.find((s) => s.action === 'record' && s.name === want.name && Math.abs(s.mhz - want.mhz) < 1e-6 && s.date === want.date && s.times[0] === want.times[0] && !s.days.length);
}

/** The list with the event booked, or its booking removed when it has one. */
export function toggleNumberBooking(slots: Slot[], e: NumberEvent, id: string): Slot[] {
  const have = bookedFor(slots, e);
  if (have) return slots.filter((s) => s !== have);
  const b = bookingFor(e, id);
  return b ? [...slots, b] : slots;
}

/** Panel subtitle: "2 on air · next E11 in 12 min". */
export function numbersSummary(rows: { onAir: NumberEvent[]; next: NumberEvent[] }, now: number, loaded: boolean): string {
  if (!loaded) return 'Asking priyom.org…';
  const n = rows.onAir.length;
  const next = rows.next[0];
  const nextPart = next ? `next ${next.station} ${until(next.start, now)}` : 'nothing in the next day';
  return `${n ? `${n} on air · ` : ''}${nextPart}`;
}
