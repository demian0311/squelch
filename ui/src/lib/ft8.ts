import type { Band, Ft8Message, Mode } from './api';

/** The dial may sit this far from a band's FT8 frequency and FT8 still be decoded. */
export const FT8_DIAL_TOL_HZ = 1_000;
/** Messages the panel keeps. */
export const FT8_KEEP = 500;

/** FT8 is decoded while USB is tuned to a frequency the band names FT8. */
export function ft8Here(band: Band | null | undefined, tuned: number, mode: Mode): boolean {
  if (mode !== 'usb' || !band?.names) return false;
  return band.names.some((n) => n.name === 'FT8' && Math.abs(n.mhz * 1e6 - tuned) <= FT8_DIAL_TOL_HZ);
}

const key = (m: Ft8Message) => `${m.slot_ms}:${Math.round(m.hz)}:${m.text}`;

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

/** Who sent it: the word after CQ (and its modifier), else the second word. Hashed calls (`<...>`) are nobody. */
export function senderOf(text: string): string | null {
  const w = text.trim().split(/\s+/);
  let call: string | undefined;
  if (w[0] === 'CQ') call = w.length >= 4 && gridOf(text) ? w[w.length - 2] : w[1];
  else call = w[1];
  return call && !call.startsWith('<') ? call : null;
}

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
  const squares = new Map<string, string>();
  // oldest first, so a newer square replaces an older one
  for (const m of [...list].reverse()) {
    const g = gridOf(m.text);
    const c = senderOf(m.text);
    if (g && c) squares.set(c, g);
  }
  const out = new Map<string, Ft8Station>();
  for (const m of list) {
    if (m.slot_ms < now - keepMs) break;
    const c = senderOf(m.text);
    const g = c ? squares.get(c) : undefined;
    if (c && g && !out.has(c)) out.set(c, { call: c, grid: g, last: m });
  }
  return [...out.values()];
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
