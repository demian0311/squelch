// The numbers on the frequency scale under a waterfall.

/** a digit at the scale's 11 px, and the least space between two numbers */
const CHAR_PX = 6.5;
const GAP_PX = 14;
/** about this many numbers where the width allows */
const WANTED = 7;

export interface FreqTick {
  /** % from the left */
  left: number;
  text: string;
}

/** The step on the 1, 2, 5, 10 ladder nearest to `hz`. */
function niceStep(hz: number): number {
  const p = 10 ** Math.floor(Math.log10(hz));
  const m = hz / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}
const decimals = (step: number) => Math.max(0, Math.min(4, 6 - Math.floor(Math.log10(step))));

/** Round frequencies between `vs` and `ve`, in MHz, far enough apart for their numbers and whole inside `widthPx`. */
export function freqTicks(vs: number, ve: number, widthPx: number): FreqTick[] {
  const span = ve - vs;
  if (!(span > 0) || !(widthPx > 0)) return [];
  // a view of the lowest frequencies can start below 0: its minus sign takes room too
  const textPx = (step: number) => Math.max(...[vs, ve].map((f) => (f / 1e6).toFixed(decimals(step)).length)) * CHAR_PX;
  let step = niceStep(span / WANTED);
  // twice a step is nearest to the next one up the ladder
  while (step < span && (step / span) * widthPx < textPx(step) + GAP_PX) step = niceStep(step * 2);
  const half = textPx(step) / 2;
  const out: FreqTick[] = [];
  for (let i = Math.ceil(vs / step); i * step < ve; i++) {
    const at = (i * step - vs) / span;
    if (at * widthPx >= half && (1 - at) * widthPx >= half) out.push({ left: at * 100, text: ((i * step) / 1e6).toFixed(decimals(step)) });
  }
  return out;
}
