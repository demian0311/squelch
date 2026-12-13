import { geoDistance } from 'd3-geo';
import type { Band, Ft8Dial, Ft8Message, Ft8Mode, Mode } from './api';

/** The dial may sit this far from a band's FT8 frequency and FT8 still be decoded. */
export const FT8_DIAL_TOL_HZ = 1_000;
/** Messages the panel keeps. */
export const FT8_KEEP = 500;

const DIAL_MODES: Record<string, Ft8Mode> = { FT8: 'ft8', FT4: 'ft4' };

/** The FT8 and FT4 dials a band names: the engine decodes each one inside the capture, whatever is tuned. */
export function ft8Dials(band: Band | null | undefined): Ft8Dial[] {
  return (band?.names ?? []).filter((n) => DIAL_MODES[n.name]).map((n) => ({ hz: Math.round(n.mhz * 1e6), mode: DIAL_MODES[n.name] }));
}

/** The FT8 screen opens while USB is tuned to a frequency the band names FT8 or FT4. */
export function ft8Here(band: Band | null | undefined, tuned: number, mode: Mode): boolean {
  if (mode !== 'usb') return false;
  return ft8Dials(band).some((d) => Math.abs(d.hz - tuned) <= FT8_DIAL_TOL_HZ);
}

/** Messages decoded on each dial within `ms` of the newest slot, by dial. */
export function dialCounts(list: Ft8Message[], ms: number): Map<number, number> {
  const out = new Map<number, number>();
  const newest = list[0]?.slot_ms ?? 0;
  for (const m of list) {
    if (m.slot_ms < newest - ms) break;
    const hz = Math.round(m.dial_hz);
    out.set(hz, (out.get(hz) ?? 0) + 1);
  }
  return out;
}

/** A dial's card title with how many messages it gave lately: "FT8 · 23". */
export function dialTitle(title: string, hz: number, counts: Map<number, number>): string {
  if (!DIAL_MODES[title]) return title;
  // a heard signal's centre sits in the passband above the dial, up to 3 kHz
  const n = [...counts].find(([d]) => hz >= d - FT8_DIAL_TOL_HZ && hz <= d + 3_000)?.[1];
  return n ? `${title} · ${n}` : title;
}

const key = (m: Ft8Message) => `${m.mode}:${Math.round(m.dial_hz)}:${m.slot_ms}:${Math.round(m.hz)}:${m.text}`;

/** Adds the status's messages to the panel's list: newest slot first, then by audio offset; repeats dropped. */
export function mergeFt8(list: Ft8Message[], incoming: Ft8Message[]): Ft8Message[] {
  const seen = new Set(list.map(key));
  const fresh = incoming.filter((m) => !seen.has(key(m)));
  if (!fresh.length) return list;
  return [...fresh, ...list].sort((a, b) => b.slot_ms - a.slot_ms || a.hz - b.hz).slice(0, FT8_KEEP);
}

/** The slot's start as FT8 lists show it: UTC, hh:mm:ss. */
export const ft8Time = (slotMs: number) => new Date(slotMs).toISOString().slice(11, 19);

/** A call for anyone to answer. */
export const isCq = (text: string) => text.startsWith('CQ ');

export function ft8Summary(slots: number, listed: number): string {
  if (!slots) return 'Waiting for the first whole slot';
  return `${listed} message${listed === 1 ? '' : 's'} · ${slots} slot${slots === 1 ? '' : 's'} decoded`;
}

// ---- the map: where a message came from ----

/** A four-character Maidenhead square (2° of longitude by 1° of latitude). RR73 is a sign-off, not a square. */
const GRID = /^[A-R]{2}[0-9]{2}$/;

/** The square a message names: its last word, when that is one. */
export function gridOf(text: string): string | null {
  const w = text.trim().split(/\s+/);
  const g = w.at(-1) ?? '';
  return w.length >= 3 && GRID.test(g) && g !== 'RR73' ? g : null;
}

/** Who sent it, or null for a hashed call (`<...>`) or free text. */
export const senderOf = (text: string): string | null => readMessage(text).from;

/** South-west corner of a square, degrees. */
export function gridCorner(grid: string): { lat: number; lon: number } {
  const c = (i: number) => grid.charCodeAt(i);
  return { lon: (c(0) - 65) * 20 - 180 + (c(2) - 48) * 2, lat: (c(1) - 65) * 10 - 90 + (c(3) - 48) };
}

/** Middle of a square, degrees. */
export function gridCentre(grid: string): { lat: number; lon: number } {
  const s = gridCorner(grid);
  return { lat: s.lat + 0.5, lon: s.lon + 1 };
}

/** A station on the map: its square and its newest message. */
export interface Ft8Station {
  call: string;
  grid: string;
  /** newest message from it, wherever it named its square */
  last: Ft8Message;
}

/** Stations heard within `keepMs` of `now`: one per sender, newest first. A message without a square places its
 *  sender by a square the same call gave in an older message. */
export function ft8Stations(list: Ft8Message[], now: number, keepMs: number): Ft8Station[] {
  const squares = squaresOf(list);
  const out = new Map<string, Ft8Station>();
  for (const m of list) {
    if (m.slot_ms < now - keepMs) break;
    const c = senderOf(m.text);
    const g = c ? squares.get(c) : undefined;
    if (c && g && !out.has(c)) out.set(c, { call: c, grid: g, last: m });
  }
  return [...out.values()];
}

/** Each sender's square, the newest it gave. */
export function squaresOf(list: Ft8Message[]): Map<string, string> {
  const squares = new Map<string, string>();
  // oldest first, so a newer square replaces an older one
  for (let i = list.length - 1; i >= 0; i--) {
    const g = gridOf(list[i].text);
    const c = senderOf(list[i].text);
    if (g && c) squares.set(c, g);
  }
  return squares;
}

/** A place's Maidenhead locator: 4 characters (a square, 2° by 1°) or 6 (a subsquare, 5' by 2.5'). */
export function placeGrid(lat: number, lon: number, chars: 4 | 6 = 6): string {
  const x = Math.min(359.9999, Math.max(0, lon + 180));
  const y = Math.min(179.9999, Math.max(0, lat + 90));
  const A = (n: number, base: number) => String.fromCharCode(base + Math.floor(n));
  let g = A(x / 20, 65) + A(y / 10, 65) + A((x % 20) / 2, 48) + A(y % 10, 48);
  if (chars === 6) g += A(((x % 2) * 60) / 5, 97) + A(((y % 1) * 60) / 2.5, 97);
  return g;
}

/** The messages that name a call, as sender or recipient, newest first. */
export function messagesOf(list: Ft8Message[], call: string, n: number): Ft8Message[] {
  const out: Ft8Message[] = [];
  for (const m of list) {
    if (m.text.split(/\s+/).includes(call)) out.push(m);
    if (out.length >= n) break;
  }
  return out;
}

/** Stations kept on the map. */
export const MAP_KEEP_MS = 5 * 60_000;

/** A curve from `a` to `b` bowed to one side by `bend` of its length: a path's `d`. */
export function arcPath(a: { x: number; y: number }, b: { x: number; y: number }, bend = 0.18): string {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const cx = (a.x + b.x) / 2 - dy * bend;
  const cy = (a.y + b.y) / 2 + dx * bend;
  return `M${a.x} ${a.y}Q${cx} ${cy} ${b.x} ${b.y}`;
}

// ---- reading a message ----

export type Ft8Kind = 'cq' | 'answer' | 'call' | 'report' | 'roger' | 'rrr' | 'done' | 'bye' | 'text';

/** Five kinds a colour can carry, from the nine a message reads as: who calls, who answers, reports, sign-offs,
 *  free text. The map's squares, arcs and cards and the list's rows wear the same one. */
export type Ft8Family = 'cq' | 'answer' | 'report' | 'bye' | 'text';
const FAMILY: Record<Ft8Kind, Ft8Family> = { cq: 'cq', answer: 'answer', call: 'answer', report: 'report', roger: 'report', rrr: 'bye', done: 'bye', bye: 'bye', text: 'text' };
export const familyOf = (kind: Ft8Kind): Ft8Family => FAMILY[kind];
/** In legend order, with its words and its colour. CQ wears the band's colour, as it did before families. */
export const FAMILIES: { family: Ft8Family; words: string; colour: string }[] = [
  { family: 'cq', words: 'Calling anyone', colour: 'var(--pane, var(--accent))' },
  { family: 'answer', words: 'Answering', colour: 'var(--blue, #5b9bd5)' },
  { family: 'report', words: 'Reports', colour: 'var(--yellow)' },
  { family: 'bye', words: 'Signing off', colour: 'var(--magenta, #a585c9)' },
  { family: 'text', words: 'Free text', colour: 'var(--fg-dim)' },
];
const COLOURS = Object.fromEntries(FAMILIES.map((f) => [f.family, f.colour])) as Record<Ft8Family, string>;
export const familyColour = (f: Ft8Family) => COLOURS[f];

/** A message taken apart: who sent it, whom it is for (null = anyone), what it says in words, a report in dB. */
export interface Reading {
  from: string | null;
  to: string | null;
  kind: Ft8Kind;
  words: string;
  /** the signal report it carries, dB */
  report: number | null;
  square: string | null;
}

const CONTINENTS: Record<string, string> = { NA: 'North America', SA: 'South America', EU: 'Europe', AS: 'Asia', AF: 'Africa', OC: 'Oceania' };
/** What a word after CQ asks for. */
function cqWords(mod: string): string {
  if (!mod) return 'Calling anyone';
  if (mod === 'DX') return 'Calling far-away stations';
  if (mod === 'POTA') return 'Calling from a park';
  if (mod === 'TEST') return 'Calling for a contest';
  if (CONTINENTS[mod]) return `Calling ${CONTINENTS[mod]}`;
  return `Calling ${mod}`;
}
const call = (w: string | undefined) => (w && !w.startsWith('<') ? w : null);

export function readMessage(text: string): Reading {
  const w = text.trim().split(/\s+/);
  const square = gridOf(text);
  if (w[0] === 'CQ') {
    // CQ [modifier] CALL [SQUARE]
    const end = square ? w.length - 1 : w.length;
    const from = call(w[end - 1]);
    const mod = w.slice(1, end - 1).join(' ');
    return { from, to: null, kind: 'cq', words: cqWords(mod), report: null, square };
  }
  if (w.length < 2) return { from: null, to: null, kind: 'text', words: 'Free text', report: null, square: null };
  const to = call(w[0]);
  const from = call(w[1]);
  const last = w[2];
  const base = { from, to, square, report: null };
  if (w.length > 3) return { from: null, to: null, kind: 'text', words: 'Free text', report: null, square: null };
  if (last === undefined) return { ...base, kind: 'call', words: 'Calling' };
  if (square) return { ...base, kind: 'answer', words: 'Answering, with square' };
  let m = /^([+-]\d{2})$/.exec(last);
  if (m) return { ...base, kind: 'report', words: 'Signal report', report: Number(m[1]) };
  m = /^R([+-]\d{2})$/.exec(last);
  if (m) return { ...base, kind: 'roger', words: 'Got it, and a report', report: Number(m[1]) };
  if (last === 'RRR') return { ...base, kind: 'rrr', words: 'Got it all' };
  if (last === 'RR73') return { ...base, kind: 'done', words: 'Done, best regards' };
  if (last === '73') return { ...base, kind: 'bye', words: 'Best regards' };
  return { from: null, to: null, kind: 'text', words: 'Free text', report: null, square: null };
}

/** "−9 dB", with a real minus sign. */
export const dbText = (db: number) => `${db < 0 ? '−' : db > 0 ? '+' : ''}${Math.abs(db)} dB`;

// ---- filtering the list ----

/** What the list keeps: one station, one square, or everything. */
export type Ft8Filter = { call: string } | { square: string } | null;
/** Which messages: all, calls for anyone, or reports. */
export type Ft8Show = 'all' | 'cq' | 'report';

export function filterFt8(list: Ft8Message[], filter: Ft8Filter, show: Ft8Show, squares: Map<string, string>): Ft8Message[] {
  return list.filter((m) => {
    const r = readMessage(m.text);
    if (show === 'cq' && r.kind !== 'cq') return false;
    if (show === 'report' && r.report === null) return false;
    if (!filter) return true;
    if ('call' in filter) return r.from === filter.call || r.to === filter.call;
    return !!r.from && squares.get(r.from) === filter.square;
  });
}

/** Distance in km and compass bearing in degrees from `a` to `b`, along the great circle. */
export function distanceBearing(a: { lat: number; lon: number }, b: { lat: number; lon: number }): { km: number; deg: number } {
  const r = Math.PI / 180;
  const [p1, p2, dl] = [a.lat * r, b.lat * r, (b.lon - a.lon) * r];
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const km = 2 * 6371 * Math.asin(Math.sqrt(h));
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return { km, deg: ((Math.atan2(y, x) / r) + 360) % 360 };
}

/** QRZ's page for a call: details need a QRZ sign-in. */
export const qrzUrl = (call: string) => `https://www.qrz.com/db/${encodeURIComponent(call)}`;

// ---- the globe ----

/** The earth's radius: the globe is drawn in km, so near the listener one unit is one km, like the other maps. */
export const EARTH_KM = 6371;

/**
 * Where a place sits on the globe centred on the listener (orthographic, in km). A place past the horizon has no spot
 * on the visible half: it goes on the rim in its direction (`far`), which an azimuthal projection keeps true.
 */
export function globeAt(
  project: (p: [number, number]) => [number, number] | null,
  site: { lat: number; lon: number },
  lon: number,
  lat: number,
): { x: number; y: number; far: boolean } {
  const [x, y] = project([lon, lat]) ?? [0, 0];
  const far = geoDistance([site.lon, site.lat], [lon, lat]) > Math.PI / 2;
  if (!far) return { x, y, far };
  const r = Math.hypot(x, y) || 1;
  return { x: (x / r) * EARTH_KM, y: (y / r) * EARTH_KM, far };
}
