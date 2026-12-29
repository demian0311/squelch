// The bubbles behind a moving ship: flat and round, as the ships are drawn (`shipart.ts`). Large and close together at the
// stern, then smaller, fewer and gone. Owner, 2026-12-29 (#147): torn foam was "an oddly realistic attempt at bubbles".

type Place = { x: number; y: number };

/** How far along the path each place is. */
export function lengths(path: Place[]): number[] {
  const out = [0];
  for (let i = 1; i < path.length; i++) out.push(out[i - 1] + Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y));
  return out;
}

/** The bubbles, and the paler, larger ones they lie on; each one path, so where they touch they are one shape. */
export interface Bubbles {
  under: string;
  over: string;
}

/** The size of a bubble at the stern and of the last one, hull widths. */
const LARGE = 0.29;
const SMALL = 0.09;
/** How far to each side their middles lie, hull widths: at the stern, and how much more at the end. */
const SIDE = 0.24;
const SPREAD = 0.36;
const RIM = 1.55;

/** One long from the stern (0 0), so that one gradient round the stern fades them for every ship. `path` from the stern back,
 * `long` how much of it they cover, `wide` the hull's width, all in one unit. */
export function bubbles(path: Place[], long: number, wide: number): Bubbles | null {
  const far = lengths(path);
  const end = far[far.length - 1];
  if (!(long > 0) || !(end > 0) || !(wide > 0)) return null;
  const at = (s: number): [number, number] => {
    const d = Math.min(end, Math.max(0, s));
    let i = 1;
    while (i < far.length - 1 && far[i] < d) i++;
    const t = far[i] > far[i - 1] ? (d - far[i - 1]) / (far[i] - far[i - 1]) : 0;
    return [path[i - 1].x + (path[i].x - path[i - 1].x) * t, path[i - 1].y + (path[i].y - path[i - 1].y) * t];
  };
  // the same scatter for every ship and at every look, or they would jump
  let seed = 23;
  const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const put = (x: number, y: number, r: number) => {
    const [a, b] = [(r / long).toFixed(4), ((2 * r) / long).toFixed(4)];
    return `M${((x - r - path[0].x) / long).toFixed(4)} ${((y - path[0].y) / long).toFixed(4)}a${a} ${a} 0 1 0 ${b} 0a${a} ${a} 0 1 0 -${b} 0z`;
  };
  const out: Bubbles = { under: '', over: '' };
  let turn = 1;
  for (let s = wide * 0.05; s < long; ) {
    const u = s / long;
    const size = wide * (SMALL + (LARGE - SMALL) * (1 - u) ** 1.2);
    const r = size * (0.55 + 0.9 * chance());
    const [x, y] = at(s);
    // the way over a good stretch: heard places wander by metres
    const [a, b] = [at(s - long * 0.12), at(s + long * 0.12)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    // anywhere across, now and then twice on one side: strict turns made two rows of beads
    const side = turn * wide * (SIDE + SPREAD * u) * chance();
    if (chance() < 0.75) turn = -turn;
    const [px, py] = [x - ((b[1] - a[1]) / l) * side, y + ((b[0] - a[0]) / l) * side];
    out.over += put(px, py, r);
    if (u < 0.75) out.under += put(px, py, r * RIM);
    s += size * (0.5 + 4 * u) * (0.7 + 0.6 * chance());
  }
  return out;
}
