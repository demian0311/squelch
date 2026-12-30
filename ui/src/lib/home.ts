// The "Near you" screen: what is on now, what is coming up, and what this radio heard here, each one click away.
// The first two come from lists and schedules and need no radio. The third is memory, filled by using the app or by a look round.
import * as unit from './units.svelte';
import type { Aircraft, AmStation, Flight, FmStation, IssPass, ShipDay, Status } from './api';
import { aircraftName } from './adsb';
import { friendlyCallsign } from './airplanes';
import { EMS_IDS } from './ems';
import { passWord } from './iss';
import { p25Site } from './p25';
import { sondeName, sondeSummary } from './radio';
import { nextStart, type Slot } from './schedule';
import { isStation, shipName } from './ships';
import { SUNSET_DEG, sunAltitude } from './sun';

export type Kind = 'air' | '2m' | '70cm' | 'ems' | 'ships' | 'sonde';

/** Where a look round goes, in order: the band, the view that switches its decoder on, and the longest it stays. */
export const STOPS: { kind: Kind; bands: string[]; view: 'air' | 'rep' | 'ems' | 'ships' | 'radio'; secs: number }[] = [
  // one turn of planes and one of messages (`AIR_TURNS`), with time to settle
  { kind: 'air', bands: ['air'], view: 'air', secs: 32 },
  { kind: '2m', bands: ['2m'], view: 'rep', secs: 12 },
  { kind: '70cm', bands: ['70cm'], view: 'rep', secs: 12 },
  // the scan's 31 hops took about 25 s in the simulator, 2026-12-25; a tower found ends the stop early
  { kind: 'ems', bands: ['ps800', 'ps700'], view: 'ems', secs: 40 },
  { kind: 'ships', bands: ['marine'], view: 'ships', secs: 15 },
  // a balloon's signal gets about 20 s of listening before the decoder gives up on it
  { kind: 'sonde', bands: ['sonde'], view: 'radio', secs: 25 },
];

/** What was heard of a kind: when last, how many, and a line about one of them. */
export interface Note {
  at: number;
  n: number;
  line: string;
}
export type Notes = Partial<Record<Kind, Note>>;
/** When a look round last finished with a kind, found or not. */
export type Looked = Partial<Record<Kind, number>>;

/** "Heard here" means today. */
export const KEEP_MS = 24 * 3600_000;
/** A note still being heard is rewritten at most this often. */
const TOUCH_MS = 30_000;
/** Heard again within this, the count goes on from the last one. */
const SAME_VISIT_MS = 30 * 60_000;

const lowest = (list: Aircraft[]) => list.filter((a) => a.alt_ft !== null && !a.on_ground).sort((a, b) => a.alt_ft! - b.alt_ft!)[0];

/** What the status says is being heard on `bandId` now. Repeaters have a memory of their own (`repeaters.heard`). */
export function hearing(status: Pick<Status, 'adsb' | 'p25' | 'ships' | 'sondes'>, bandId: string | null): { kind: Kind; n: number; line: string } | null {
  if (bandId === 'air' && status.adsb?.aircraft.length) {
    const list = status.adsb.aircraft;
    const a = lowest(list);
    return { kind: 'air', n: list.length, line: a ? `Lowest ${friendlyCallsign(aircraftName(a))} at ${unit.height(a.alt_ft!)}` : '' };
  }
  if (bandId && EMS_IDS.includes(bandId) && status.p25 && status.p25.state !== 'searching') {
    const site = p25Site(status.p25);
    return site ? { kind: 'ems', n: 1, line: site } : null;
  }
  if (bandId === 'marine') {
    const list = (status.ships?.ships ?? []).filter((s) => !isStation(s.mmsi));
    // one that has said its name, if any has
    const near = [...list].sort((a, b) => +!!b.name - +!!a.name || b.power_db - a.power_db)[0];
    return near ? { kind: 'ships', n: list.length, line: `Loudest ${shipName(near)}` } : null;
  }
  if (bandId === 'sonde' && status.sondes.length) {
    const s = status.sondes[0];
    return { kind: 'sonde', n: status.sondes.length, line: `${sondeName(s)} · ${sondeSummary(s)}` };
  }
  return null;
}

/** The notes with what is heard now; the same object when there is nothing worth writing. */
export function noteNow(notes: Notes, now: { kind: Kind; n: number; line: string } | null, ms: number): Notes {
  if (!now) return notes;
  const old = notes[now.kind];
  const fresh = old && ms - old.at < SAME_VISIT_MS;
  if (old && ms - old.at < TOUCH_MS && now.n <= old.n) return notes;
  return { ...notes, [now.kind]: { at: ms, n: fresh ? Math.max(old.n, now.n) : now.n, line: now.line || old?.line || '' } };
}

/** The flight and ship logs of the last day, as notes: they know of more than the last visit. */
export function logNotes(flights: Flight[], days: ShipDay[], ms: number): Notes {
  const out: Notes = {};
  const f = flights.filter((x) => ms - x.last_ms < KEEP_MS);
  if (f.length) out.air = { at: Math.max(...f.map((x) => x.last_ms)), n: new Set(f.map((x) => x.icao)).size, line: '' };
  const s = days.flatMap((d) => d.ships).filter((x) => ms - x.last_ms < KEEP_MS && !isStation(x.mmsi));
  if (s.length) {
    const last = s.reduce((a, b) => (b.last_ms > a.last_ms ? b : a));
    out.ships = { at: last.last_ms, n: new Set(s.map((x) => x.mmsi)).size, line: `Last ${shipName(last)}` };
  }
  return out;
}

/** The repeaters of a band heard in the last day, from their own memory (output Hz → ms). */
export function repeaterNote(memory: Record<string, number>, lowMhz: number, highMhz: number, ms: number): Note | null {
  const on = Object.entries(memory).filter(([hz, at]) => +hz >= lowMhz * 1e6 && +hz <= highMhz * 1e6 && ms - at < KEEP_MS);
  if (!on.length) return null;
  const [hz, at] = on.reduce((a, b) => (b[1] > a[1] ? b : a));
  return { at, n: on.length, line: `Last on ${(+hz / 1e6).toFixed(3)} MHz` };
}

/** Two notes of one kind: the later one's time and words, the larger count. Either older than a day does not count. */
export function newer(a: Note | null | undefined, b: Note | null | undefined, ms: number): Note | null {
  const [x, y] = [a, b].map((n) => (n && ms - n.at < KEEP_MS ? n : null));
  if (!x || !y) return x ?? y;
  const [last, other] = x.at >= y.at ? [x, y] : [y, x];
  return { at: last.at, n: Math.max(x.n, y.n), line: last.line || other.line };
}

const WORDS: Record<Kind, [string, string]> = {
  air: ['plane', 'planes'],
  '2m': ['repeater on air', 'repeaters on air'],
  '70cm': ['repeater on air', 'repeaters on air'],
  ems: ['tower found', 'towers found'],
  ships: ['ship', 'ships'],
  sonde: ['balloon', 'balloons'],
};

/** A "Heard here" card's words. A kind that was checked and silent says so, with the time: it is never just blank. */
export function heardCard(kind: Kind, note: Note | null, looked: number | undefined, ms: number): { big: string; sub: string; when: string } {
  if (note) return { big: `${note.n} ${WORDS[kind][note.n === 1 ? 0 : 1]}`, sub: note.line, when: ago(note.at, ms) };
  if (looked && ms - looked < KEEP_MS) return { big: 'Nothing heard', sub: '', when: `checked ${ago(looked, ms)}` };
  return { big: 'Not checked yet', sub: '', when: '' };
}

export function ago(at: number, ms: number): string {
  const min = Math.max(0, Math.floor((ms - at) / 60_000));
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : `${Math.floor(min / 60)} h ago`;
}

/** FM stations to offer: the ones this radio heard first, strongest first, then the ones best inside their reach. */
export function fmPicks(near: FmStation[], heard: { hz: number; snrDb: number }[], max = 4): FmStation[] {
  const snr = new Map(heard.map((h) => [h.hz, h.snrDb]));
  const seen = new Set<number>();
  return near
    .filter((s) => s.in_reach)
    .sort((a, b) => (snr.get(b.hz) ?? -1) - (snr.get(a.hz) ?? -1) || a.km / a.reach_km - b.km / b.reach_km)
    .filter((s) => !seen.has(s.hz) && seen.add(s.hz))
    .slice(0, max);
}

/** AM stations that come in from far away after dark, nearest first. */
export const nightAm = (list: AmStation[]) => list.filter((s) => s.at_night && !s.in_reach).sort((a, b) => a.km - b.km);

/** The next sunset within a day, ms, or null: it is dark already, or the sun does not set. */
export function sunsetAfter(lat: number, lon: number, ms: number): number | null {
  const MIN = 60_000;
  if (sunAltitude(lat, lon, ms) < SUNSET_DEG) return null;
  for (let t = ms; t < ms + 24 * 60 * MIN; t += 10 * MIN) {
    if (sunAltitude(lat, lon, t + 10 * MIN) >= SUNSET_DEG) continue;
    let at = t;
    while (sunAltitude(lat, lon, at) >= SUNSET_DEG) at += MIN;
    return at;
  }
  return null;
}

/** The next pass worth waiting for within a day: the first that is not "Hard to hear", else the first. */
export function nextPass(passes: IssPass[], nowS: number): IssPass | null {
  const soon = passes.filter((p) => p.rise > nowS && p.rise < nowS + 86_400);
  return soon.find((p) => passWord(p.max_elevation) !== 'Hard to hear') ?? soon[0] ?? null;
}

/** Your next bookings within a day, soonest first. */
export function nextSlots(slots: Slot[], now: Date, max = 2): { slot: Slot; start: Date }[] {
  return slots
    .map((slot) => ({ slot, start: nextStart(slot, now) }))
    .filter((x): x is { slot: Slot; start: Date } => !!x.start && x.start.getTime() - now.getTime() < 86_400_000)
    .sort((a, b) => a.start.getTime() - b.start.getTime())
    .slice(0, max);
}
