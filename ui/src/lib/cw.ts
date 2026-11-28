// CW (Morse): when the engine reads it, and how the page shows what it read.
import type { Mode } from './api';
import { segmentAt } from './bandplan';

/** Morse is read while USB or LSB sits in a CW or beacon block of the band plan. */
export function cwHere(bandId: string | undefined, tuned: number, mode: Mode): boolean {
  if (mode !== 'usb' && mode !== 'lsb') return false;
  const s = segmentAt(bandId, tuned);
  return !!s && (s.use === 'beacon' || /\bCW\b/.test(s.name));
}

/** Characters of the newest text the sub-line shows. */
export const TAIL_CHARS = 44;

/** The end of the text, starting at a word where it can: the sub-line never ends in an ellipsis. */
export function cwTail(text: string, max = TAIL_CHARS): string {
  const t = text.trim();
  if (t.length <= max) return t;
  const cut = t.slice(-max);
  const sp = cut.indexOf(' ');
  return sp >= 0 && sp < max / 2 ? cut.slice(sp + 1) : cut;
}

/** "18 wpm · 650 Hz tone", or nothing before ggmorse has locked on. */
export function cwSummary(wpm: number, pitchHz: number): string {
  if (!wpm || !pitchHz) return 'Listening for Morse';
  return `${Math.round(wpm)} wpm · ${Math.round(pitchHz)} Hz tone`;
}
