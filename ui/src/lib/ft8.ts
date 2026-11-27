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
