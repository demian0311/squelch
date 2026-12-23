// What each kind of ship looks like: from above for the map, from the side for the list and the guide.
// Issue "Ships map: draw each kind of ship so it looks like one" (#105), mockup https://claude.ai/artifact/32TVuLQbM8B4R2B8VWbbRc, option 1.
import type { Ship } from './api';
import { FAMILIES, FAMILY_COLOUR, FAMILY_WORD, LEAST_PX, shipFamily, sizeStep, type Family } from './ships';

/** One flat colour. `fill` 'hull' is the family's own colour; with `line` the path is a stroke that wide. */
export interface Layer {
  d: string;
  fill: string;
  line?: number;
}

const WHITE = '#f4f7fa';
/** From the side a cabin lies on the list's own background, which is white in a light theme. */
const CABIN = `color-mix(in srgb, ${WHITE} 80%, var(--fg-dim))`;
const DARK = '#2a3542';
const GREY = '#aab4bf';
const POOL = '#38a9d6';
const LIFEBOAT = '#f08a3c';
const CRANE = '#e8b43c';
const CONTAINERS = ['#d98a62', '#6fa3cf', '#d9c46a', '#b9c2cb', '#7fb58a'];

const n = (v: number) => String(Math.round(v * 100) / 100);
const box = (x: number, y: number, w: number, h: number) => `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}z`;
const round = (x: number, y: number, w: number, h: number, r: number) =>
  `M${n(x + r)} ${n(y)}h${n(w - 2 * r)}q${n(r)} 0 ${n(r)} ${n(r)}v${n(h - 2 * r)}q0 ${n(r)} ${n(-r)} ${n(r)}h${n(2 * r - w)}q${n(-r)} 0 ${n(-r)} ${n(-r)}v${n(2 * r - h)}q0 ${n(-r)} ${n(r)} ${n(-r)}z`;
const dot = (x: number, y: number, r: number) => `M${n(x - r)} ${n(y)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0z`;
const row = (count: number, f: (i: number) => string) => Array.from({ length: count }, (_, i) => f(i)).join('');
const stacks = (across: number, along: number, at: (a: number, b: number) => string): Layer[] =>
  CONTAINERS.map((fill, k) => ({ fill, d: row(across, (a) => row(along, (b) => ((b * 2 + a * 3) % CONTAINERS.length === k ? at(a, b) : ''))) }));

// ---- from above: bow up, 28 wide (-14..14) and 100 long (-50..50), stretched to the ship's own size ----
export const DECK_WIDE = 28;
export const DECK_LONG = 100;
const SHIP = 'M0 -50C6 -45 13 -38 13.5 -27L13.5 42Q13.5 50 7 50H-7Q-13.5 50 -13.5 42V-27C-13 -38 -6 -45 0 -50Z';
const YACHT = 'M0 -50C9 -38 13 -22 13 -4V46Q13 50 9 50H-9Q-13 50 -13 46V-4C-13 -22 -9 -38 0 -50Z';
const YACHT_TOP: Layer[] = [
  { fill: WHITE, d: 'M0 -24C7 -20 9 -10 9 0V32H-9V0C-9 -10 -7 -20 0 -24Z' },
  { fill: DARK, d: 'M0 -18C5 -15 7.5 -9 7.5 -3H-7.5C-7.5 -9 -5 -15 0 -18Z' },
  { fill: GREY, d: round(-6, 6, 12, 12, 2) },
];

/** The first layer is the hull; the map draws the dark edge round it. */
export const DECK: Record<Family, Layer[]> = {
  passenger: [
    { fill: 'hull', d: SHIP },
    { fill: '#4d7fae', d: dot(0, -40, 3.6) },
    { fill: WHITE, d: 'M0 -33C6 -32 10.5 -27 10.5 -21V44H-10.5V-21C-10.5 -27 -6 -32 0 -33Z' },
    { fill: DARK, d: 'M-10.5 -20Q0 -27 10.5 -20V-17Q0 -24 -10.5 -17Z' },
    { fill: LIFEBOAT, d: row(7, (i) => box(-13, -10 + i * 6.4, 2.6, 4.6) + box(10.4, -10 + i * 6.4, 2.6, 4.6)) },
    { fill: POOL, d: round(-6, -10, 12, 15, 3) + dot(0, 12, 4) },
    { fill: '#2f6fae', d: round(-5, 21, 10, 10, 2) },
    { fill: DARK, d: box(-3, 23, 6, 6) },
    { fill: '#7dbb7a', d: box(-8, 36, 16, 6) },
  ],
  fast: [
    { fill: 'hull', d: 'M-9 -50C-5 -42 -4 -36 -4 -30H4C4 -36 5 -42 9 -50C13 -42 14 -34 14 -24V48H5V44H-5V48H-14V-24C-14 -34 -13 -42 -9 -50Z' },
    { fill: WHITE, d: 'M-9 -26Q0 -32 9 -26L10.5 38H-10.5Z' },
    { fill: GREY, d: row(3, (i) => box(-7, -10 + i * 8, 14, 2.4)) },
    { fill: DARK, d: 'M-9 -24Q0 -30 9 -24V-19Q0 -24 -9 -19Z' + box(-8, 26, 4, 8) + box(4, 26, 4, 8) },
  ],
  cargo: [
    { fill: 'hull', d: SHIP },
    ...stacks(4, 6, (a, b) => box(-11 + a * 5.6, -34 + b * 10, 5, 8.6)),
    { fill: WHITE, d: box(-13, 27, 26, 8) },
    { fill: DARK, d: box(-11, 28.4, 22, 2) + box(-4, 38, 8, 7) },
  ],
  tanker: [
    { fill: 'hull', d: 'M0 -50C9 -49 13.5 -42 13.5 -33L13 43Q12 50 7 50H-7Q-12 50 -13 43L-13.5 -33C-13.5 -42 -9 -49 0 -50Z' },
    { fill: '#a9574d', d: row(5, (i) => dot(-7.5, -32 + i * 12, 2.2) + dot(7.5, -32 + i * 12, 2.2)) },
    { fill: WHITE, d: box(-1.6, -38, 3.2, 62) + box(-11, -9, 9.4, 3) + box(1.6, -9, 9.4, 3) + box(-12, 27, 24, 9) },
    { fill: DARK, d: box(-10, 28.6, 20, 2.2) + box(-4, 39, 8, 7) },
  ],
  tug: [
    { fill: 'hull', d: 'M0 -50C10 -48 14 -36 14 -22V34Q14 50 4 50H-4Q-14 50 -14 34V-22C-14 -36 -10 -48 0 -50Z' },
    { fill: '#b4693a', d: 'M0 -46C8 -44 11.5 -34 11.5 -22V34Q11.5 46 3 46H-3Q-11.5 46 -11.5 34V-22C-11.5 -34 -8 -44 0 -46Z' },
    { fill: WHITE, d: round(-8, -26, 16, 28, 3) },
    { fill: DARK, d: round(-6.5, -22, 13, 6, 1.5) + dot(-4, 8, 2.6) + dot(4, 8, 2.6) + box(-0.9, 22, 1.8, 24) },
    { fill: GREY, d: dot(0, 22, 4) },
  ],
  patrol: [
    { fill: 'hull', d: 'M0 -50C5 -40 12 -24 12 -4V44Q12 50 8 50H-8Q-12 50 -12 44V-4C-12 -24 -5 -40 0 -50Z' },
    { fill: GREY, d: 'M0 -20L8 -12V14H-8V-12Z' },
    { fill: DARK, d: dot(0, -29, 3.2) + box(-0.8, -42, 1.6, 10) + 'M-7 -11L0 -17L7 -11V-7H-7Z' + box(-3, 4, 6, 7) },
    { fill: '#8b96a2', d: dot(0, 32, 9) },
    { fill: WHITE, d: 'M-3 27V37M3 27V37M-3 32H3', line: 1.8 },
  ],
  sail: [
    { fill: 'hull', d: 'M0 -50C8 -34 12 -10 11 14C10 32 8 42 6 50H-6C-8 42 -10 32 -11 14C-12 -10 -8 -34 0 -50Z' },
    { fill: '#d8b98c', d: 'M0 -42C6 -28 8.5 -8 8 14C7.5 30 6 40 5 46H-5C-6 40 -7.5 30 -8 14C-8.5 -8 -6 -28 0 -42Z' },
    { fill: DARK, d: round(-4, 8, 8, 26, 3) },
    { fill: WHITE, d: 'M0 -38C16 -18 15 0 2 -8ZM0 -8C18 8 16 32 3 40Z' },
    { fill: DARK, d: box(-0.8, -9, 1.6, 49) + dot(0, -9, 1.8) },
  ],
  motor: [{ fill: 'hull', d: YACHT }, ...YACHT_TOP, { fill: '#c39a68', d: box(-9, 36, 18, 9) }],
  service: [{ fill: 'hull', d: YACHT }, ...YACHT_TOP, { fill: LIFEBOAT, d: box(-9, 36, 18, 9) }],
  fishing: [
    { fill: 'hull', d: 'M0 -50C10 -42 14 -26 14 -8V38Q14 50 8 50H-8Q-14 50 -14 38V-8C-14 -26 -10 -42 0 -50Z' },
    { fill: GREY, d: 'M-14 6L-30 -6M14 6L30 -6', line: 2.4 },
    { fill: WHITE, d: round(-8, -28, 16, 20, 2) },
    { fill: '#a8632f', d: box(-10, -2, 20, 24) },
    { fill: DARK, d: box(-6.5, -25, 13, 5) + box(-7, 2, 14, 7) },
    { fill: '#3f9a86', d: round(-8, 30, 16, 9, 3) },
  ],
  other: [
    { fill: 'hull', d: 'M-14 -46Q-14 -50 -10 -50H10Q14 -50 14 -46V46Q14 50 10 50H-10Q-14 50 -14 46Z' },
    { fill: '#8d959e', d: box(-11.5, -47, 23, 94) },
    { fill: '#a9b1ba', d: box(-9, -22, 18, 52) },
    { fill: WHITE, d: box(-11, -44, 22, 14) },
    { fill: DARK, d: box(-9, -42, 18, 3.4) + box(-9, 36, 7, 7) },
    { fill: CRANE, d: 'M-7 26L6 -14', line: 3 },
    { fill: CRANE, d: dot(-7, 26, 4) },
  ],
  unknown: [{ fill: 'hull', d: SHIP }],
};

/** Length over width while a ship is small on screen: wider than most real ones, so the deck can be read. */
export const DECK_RATIO: Record<Family, number> = {
  passenger: 4.6, fast: 3.2, cargo: 4.2, tanker: 4.2, tug: 2.5, patrol: 4.4, sail: 3.1, motor: 3, service: 3, fishing: 2.8, other: 2.5, unknown: 3.4,
};

// ---- from the side: bow right, 100 long, the waterline at y 0 ----
export const SIDE_BOX = '-51 -55 102 57';
export const SIDE: Record<Family, Layer[]> = {
  passenger: [
    { fill: 'hull', d: 'M-48 -12H50L43 0H-45Z' },
    { fill: '#2f6fae', d: 'M-24 -32L-27 -42H-17L-14 -32Z' },
    { fill: CABIN, d: 'M-46 -12V-22H-40V-28H-34V-33H26L31 -28H34L38 -20H42L45 -12Z' },
    { fill: DARK, d: row(3, (j) => row(11, (i) => box(-38 + i * 6.4, -19 - j * 4.6, 3.8, 1.9))) },
    { fill: LIFEBOAT, d: row(6, (i) => box(-30 + i * 9, -14.6, 6.5, 2.6)) },
  ],
  fast: [
    { fill: 'hull', d: 'M-46 -9H36L50 -13L40 0H-44Z' },
    { fill: CABIN, d: 'M-42 -9V-24H-12V-31H2V-24H20L36 -10V-9Z' },
    { fill: DARK, d: box(-38, -21, 56, 3.6) + box(-38, -15, 62, 2.6) },
  ],
  cargo: [
    { fill: 'hull', d: 'M-48 -11H44L50 -14L44 0H-45Z' },
    ...stacks(6, 3, (a, b) => box(-26 + a * 11, -18 - b * 7, 10, 6.2)),
    { fill: CABIN, d: box(-43, -34, 12, 23) },
    { fill: DARK, d: box(-43, -31, 12, 3) + box(-40, -40, 5, 6) },
  ],
  tanker: [
    { fill: 'hull', d: 'M-48 -10H46L50 -12L45 0H-45Z' },
    { fill: CABIN, d: box(-26, -13, 66, 1.8) + row(5, (i) => box(-20 + i * 13, -11.2, 1.6, 1.4)) + box(-44, -31, 14, 21) },
    { fill: CABIN, d: 'M4 -12V-22M0 -22H8', line: 2 },
    { fill: DARK, d: box(-44, -28, 14, 3) + box(-41, -37, 5, 6) },
  ],
  tug: [
    { fill: 'hull', d: 'M-46 -8L-20 -10L20 -14L46 -22L42 0H-40Z' },
    { fill: CABIN, d: 'M-4 -11V-29H2V-41H20V-29H22V-14L20 -14Z' },
    { fill: DARK, d: box(3, -38.5, 16, 5) + box(-12, -36, 6, 26) + row(5, (i) => dot(-30 + i * 16, -4, 2.6)) },
    { fill: GREY, d: box(10, -52, 2, 11) },
  ],
  patrol: [
    { fill: 'hull', d: 'M-48 -11H30L50 -17L42 0H-45Z' },
    { fill: GREY, d: 'M-14 -11V-25H-4V-33H10L16 -24H20V-11Z' },
    { fill: GREY, d: 'M1 -33V-50M-4 -44H6', line: 2 },
    { fill: DARK, d: box(-2, -31, 12, 3.6) + box(26, -16, 6, 4) + box(32, -16, 9, 1.6) + box(-46, -13, 28, 2) },
  ],
  sail: [
    { fill: 'hull', d: 'M-36 -8H40L30 0H-28Z' },
    { fill: GREY, d: box(0, -54, 1.8, 46) },
    { fill: CABIN, d: 'M-1 -52V-11H-32Z' },
    { fill: '#d9cbe8', d: 'M4 -48C16 -31 24 -20 34 -10H4Z' },
  ],
  motor: [
    { fill: 'hull', d: 'M-44 -11L48 -17C42 -8 34 -2 28 0H-42Z' },
    { fill: CABIN, d: 'M-34 -11V-23H6L20 -15Z' + box(-24, -30, 22, 3) },
    { fill: DARK, d: 'M-28 -21H4L12 -16H-28Z' },
    { fill: GREY, d: box(-20, -27, 2, 4) + box(-8, -27, 2, 4) },
  ],
  service: [
    { fill: 'hull', d: 'M-44 -10L10 -12L48 -18C42 -8 34 -2 28 0H-42Z' },
    { fill: LIFEBOAT, d: 'M-8 -11V-30H18L24 -13Z' },
    { fill: DARK, d: 'M-4 -27H16L18.5 -20H-4Z' },
    { fill: GREY, d: 'M4 -30V-44M-1 -39H9M-40 -10V-17H-10', line: 1.8 },
  ],
  fishing: [
    { fill: 'hull', d: 'M-46 -12L10 -12L48 -24L38 0H-42Z' },
    { fill: CABIN, d: 'M4 -12V-36H24V-16L10 -12Z' },
    { fill: DARK, d: box(6, -33, 16, 5) },
    { fill: GREY, d: 'M-14 -12V-54M-14 -50L-44 -18M-14 -50L22 -36', line: 2 },
    { fill: '#3f9a86', d: round(-40, -18, 14, 6, 2) },
  ],
  other: [
    { fill: 'hull', d: 'M-48 -10H48L42 0H-42Z' },
    { fill: CABIN, d: box(26, -30, 16, 20) },
    { fill: DARK, d: box(26, -27, 16, 4) },
    { fill: CRANE, d: box(-20, -20, 12, 10) },
    { fill: CRANE, d: 'M-14 -20L16 -46V-24', line: 3 },
    { fill: GREY, d: box(-44, -15, 16, 5) },
  ],
  unknown: [{ fill: 'hull', d: 'M-46 -12H-30V-24H-6V-12H48L40 0H-42Z' }],
};

/** A passenger ship shorter than this is a ferry or a tour boat, and is drawn as one. */
export const CRUISE_FROM_M = 100;
export const artOf = (f: Family, length_m: number | null): Family => (f === 'passenger' && length_m !== null && length_m < CRUISE_FROM_M ? 'fast' : f);

/** While a ship is small it is drawn up to this wide, px, so its deck can be read; larger, its true width is wider than this. */
const READABLE_PX = 15;

/** How large a ship is drawn, px. Its true length once that is over `LEAST_PX`. Its true width, but not a thin line while it is
 * small: a 348 x 42 m ship at harbour zoom was 50 x 6 px, "a freakishly long dart" (owner, 2026-12-22). `true`: the length is true. */
export function hullSize(s: Pick<Ship, 'ship_type' | 'length_m' | 'beam_m'>, kmPerPx: number): { long: number; wide: number; true: boolean } {
  const ratio = DECK_RATIO[artOf(shipFamily(s.ship_type), s.length_m)];
  const px = (m: number | null) => (m ?? 0) / 1000 / kmPerPx;
  const least = LEAST_PX[sizeStep(s.length_m)];
  const long = Math.max(least, px(s.length_m));
  const readable = Math.min(long / ratio, Math.max(READABLE_PX, least / ratio));
  // a ship that sends no width has the drawing's own
  return { long, wide: s.beam_m ? Math.max(px(s.beam_m), readable) : long / ratio, true: long > least };
}

/** The family's colour, lightened so it stands out from the land (#101). */
export const hullFill = (f: Family) => (FAMILY_COLOUR[f] === 'var(--fg-bright)' ? 'var(--fg-bright)' : `color-mix(in srgb, ${FAMILY_COLOUR[f]} 65%, var(--fg-bright))`);

/** The guide's key to the ships: every kind from above and from the side, with its word. */
export function shipMarks(): string {
  const ROW = 46;
  const COL = 180;
  const draw = (layers: Layer[], f: Family) =>
    layers.map((l) => (l.line ? `<path d="${l.d}" fill="none" stroke="${l.fill}" stroke-width="${l.line}"/>` : `<path d="${l.d}" fill="${l.fill === 'hull' ? hullFill(f) : l.fill}"/>`)).join('');
  const cells = FAMILIES.map((f, i) => {
    const x = (i % 2) * COL;
    const y = Math.floor(i / 2) * ROW;
    const long = 40;
    return (
      `<g transform="translate(${x + 14} ${y + 23}) scale(${n(long / DECK_RATIO[f] / DECK_WIDE)} ${long / DECK_LONG})">${draw(DECK[f], f)}</g>` +
      `<g transform="translate(${x + 60} ${y + 36}) scale(0.56)">${draw(SIDE[f], f)}</g>` +
      `<text x="${x + 96}" y="${y + 33}">${FAMILY_WORD[f]}</text>`
    );
  });
  return `<svg viewBox="0 0 ${2 * COL} ${Math.ceil(FAMILIES.length / 2) * ROW}" xmlns="http://www.w3.org/2000/svg" font-size="11" fill="currentColor">${cells.join('')}</svg>`;
}
