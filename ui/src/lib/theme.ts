// Maps the Omarchy colours file onto CSS variables and the waterfall colour scale.
import type { Theme } from './api';

/** `auto` follows the computer. Only used where there is no Omarchy theme, which always wins. */
export type Colours = 'auto' | 'light' | 'dark';

// Squelch's own two looks, in the same roles as an Omarchy colours file: `dark_background` lies behind everything,
// `background` is a panel on it, `lighter_background` a field on that, `darker_background` a map or the waterfall.
export const DARK: Theme = {
  mode: 'dark',
  accent: '#7db9ff',
  selection: '#394878',
  muted: '#3d4b7a',
  background: '#222d52',
  dark_background: '#182140',
  darker_background: '#10172e',
  lighter_background: '#2d3a64',
  foreground: '#e8eefc',
  dark_foreground: '#8794ba',
  light_foreground: '#b3c0e0',
  bright_foreground: '#f7f9ff',
  red: '#ff8d7e',
  yellow: '#ffd45e',
  orange: '#ffb066',
  green: '#7ddb98',
  cyan: '#63d8cf',
  blue: '#7db9ff',
  magenta: '#cda4ff',
};
export const LIGHT: Theme = {
  mode: 'light',
  accent: '#1a6fc8',
  selection: '#cbdff1',
  muted: '#bfd4e8',
  background: '#ffffff',
  dark_background: '#d9eafa',
  darker_background: '#e6f0f9',
  lighter_background: '#edf5fc',
  foreground: '#1d3a55',
  dark_foreground: '#6b8299',
  light_foreground: '#4b657d',
  bright_foreground: '#0f2940',
  red: '#cc3b2a',
  yellow: '#8f6400',
  orange: '#ad5800',
  green: '#1a7f43',
  cyan: '#0a7c7c',
  blue: '#1a6fc8',
  magenta: '#8649c4',
};

const HEX = /^#[0-9a-f]{6}$/i;
const HUES = ['accent', 'red', 'yellow', 'orange', 'green', 'cyan', 'blue', 'magenta'] as const;
/** A theme's hue is also a text colour here, so on a panel it is never fainter than this. */
export const HUE_CONTRAST = 3;

/** The computer has an Omarchy theme: its colours are used and there is nothing to choose. */
export const fromOmarchy = (t: Theme) => HEX.test(t.background ?? '');

/** Every role filled in: the Omarchy theme if there is one, else the look chosen in Settings. */
export function resolve(t: Theme, colours: Colours = 'auto', systemDark = true): Theme {
  if (!fromOmarchy(t)) return { ...((colours === 'auto' ? systemDark : colours === 'dark') ? DARK : LIGHT) };
  const light = t.mode ? t.mode === 'light' : luminance(t.background) > 0.4;
  const out: Theme = { ...(light ? LIGHT : DARK), mode: light ? 'light' : 'dark' };
  for (const [k, v] of Object.entries(t)) if (k === 'name' || HEX.test(v)) out[k] = v;
  for (const h of HUES) out[h] = readable(out[h], out.background);
  return out;
}

/** `c`, moved towards black or white until it reads on `ground`. */
function readable(c: string, ground: string): string {
  const end = luminance(ground) > 0.18 ? '#000000' : '#ffffff';
  let out = c;
  for (let k = 0.05; contrast(out, ground) < HUE_CONTRAST && k <= 1; k += 0.05) out = mix(c, end, k);
  return out;
}

/** Text over a button or square filled with a band's colour: one choice per theme, the one that reads best on all of them. */
export function onHue(t: Theme): string {
  const least = (c: string) => Math.min(...Object.values(GROUP_HUES).map((h) => contrast(c, t[h])));
  return least('#ffffff') >= least('#101626') ? '#ffffff' : '#101626';
}

export function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function mix(a: string, b: string, t: number): string {
  const x = rgb(a);
  const y = rgb(b);
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

// Each band group wears one theme colour, so a glance says which kind of band is tuned.
const GROUP_HUES: Record<string, keyof Theme> = { listen: 'blue', safety: 'red', ham: 'green', data: 'orange', space: 'magenta' };
const SPARE_HUES: (keyof Theme)[] = ['cyan', 'yellow', 'blue', 'green', 'orange', 'magenta', 'red'];

export function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** WCAG contrast of two colours, 1 (the same) to 21. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Land against water is never less than this, whatever the theme. */
export const LAND_CONTRAST = 2.2;

/** Hue in degrees, saturation and lightness 0 to 1. */
function hsl(hex: string): [number, number, number] {
  const [r, g, b] = rgb(hex).map((v) => v / 255);
  const top = Math.max(r, g, b);
  const d = top - Math.min(r, g, b);
  const l = top - d / 2;
  if (!d) return [0, 0, l];
  const h = top === r ? ((g - b) / d + 6) % 6 : top === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, d / (1 - Math.abs(2 * l - 1)), l];
}

function fromHsl(h: number, s: number, l: number): string {
  const at = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return '#' + [at(0), at(8), at(4)].map((v) => v.toString(16).padStart(2, '0')).join('');
}

/** A theme colour this grey has no hue worth taking. */
const GREY = 0.1;

/** The night and day chart of the Ships and world maps: green land in blue water with a brighter or darker shoreline (#111).
 * Only the hue comes from the theme. Mixing its colours together turned the land grey, so how strong and how light each part is
 * is fixed here. By night the land stays dark enough that what is drawn on the map is the brightest thing there (#101). */
export function chartColours(t: Theme): { water: string; land: string; shore: string; road: string; pier: string; shallow: string } {
  const light = t.mode === 'light';
  const own = light ? LIGHT : DARK;
  const hue = (a: 'green' | 'blue', b: 'yellow' | 'green' | 'magenta', k: number) => {
    const c = mix(t[a], t[b], k);
    return hsl(hsl(c)[1] < GREY ? mix(own[a], own[b], k) : c)[0];
  };
  // by day a leaf green on clear blue, by night a sea green on navy
  const g = light ? hue('green', 'yellow', 0.35) : hue('blue', 'green', 0.8);
  const b = hue('blue', 'magenta', light ? 0 : 0.2);
  const land = light ? fromHsl(g, 0.57, 0.88) : fromHsl(g, 0.3, 0.42);
  // hues differ in brightness at one lightness: deepen the water until the coast stands off
  let deep = light ? 0.68 : 0.25;
  const sea = () => fromHsl(b, light ? 0.67 : 0.47, deep);
  while (contrast(land, sea()) < LAND_CONTRAST && deep > 0.02) deep -= 0.01;
  const shore = light ? fromHsl(g, 0.28, 0.56) : fromHsl(g, 0.52, 0.77);
  // by day the shoreline is about as bright as the water, and a thin pier in it is lost
  const pier = light ? land : shore;
  return { water: sea(), land, shore, pier, shallow: mix(sea(), light ? t.background : t.blue, light ? 0.55 : 0.5), road: light ? mix(land, shore, 0.45) : mix(land, t.darker_background, 0.45) };
}

/** White on a sign is never less than this. */
export const SIGN_CONTRAST = 4.5;
/** An airport's mark: the blue of a road sign with white on it. The hue is the theme's, but its own blue is pale by night. */
export function airportSign(t: Theme): { disc: string; ink: string } {
  const ink = '#ffffff';
  const own = hsl(t.blue);
  const h = own[1] < GREY ? hsl(LIGHT.blue)[0] : own[0];
  let l = 0.44;
  while (contrast(fromHsl(h, 0.77, l), ink) < SIGN_CONTRAST && l > 0.1) l -= 0.01;
  return { disc: fromHsl(h, 0.77, l), ink };
}

/** Rain on the maps: the theme's violet, which is neither land nor water; by night dimmed, so planes and names stay brighter. */
export const rainColour = (t: Theme) => (t.mode === 'light' ? t.magenta : mix(t.magenta, t.darker_background, 0.15));

/** How far each band of `lib/seafloor.ts` is from the chart's water to the deepest blue. The shallows are the water itself:
 * paler ones were lost beside the land (owner, 2026-12-25). 4500 to 7500 m is one shade, or the ocean's plains are speckled.
 * Faint on purpose: twice this was too strong (owner, 2026-12-25). */
const DEEPER = [0, 0.08, 0.16, 0.24, 0.31, 0.31, 0.5];
/** The sea floor, a colour for each band, never paler than the chart's water. */
export function seaFloor(t: Theme): string[] {
  const { water } = chartColours(t);
  const deep = t.mode === 'light' ? mix(water, mix(t.blue, t.bright_foreground, 0.5), 0.62) : mix(water, mix(t.darker_background, '#000000', 0.6), 0.72);
  return DEEPER.map((k) => mix(water, deep, k));
}

const ROCK = '#f3e3c4';
/** What the hills are shaded with over the chart's land, and its colour by height: green at the sea, drier with height, pale
 * rock on top. It stays in the land's hue: orange over green went muddy, and a grey top looked like water. */
export function terrainColours(t: Theme): { shadow: string; light: string; heights: [number, string, number][]; low: [number, string, number][]; rain: string; sea: string[] } {
  const { land, shore } = chartColours(t);
  const light = t.mode === 'light';
  // by night no brighter than the land at the sea, or planes and names fade over the mountains (seen over Colorado)
  const dim = (c: string) => {
    let out = c;
    for (let k = 0.04; luminance(out) > luminance(land) && k < 1; k += 0.04) out = mix(c, t.darker_background, k);
    return out;
  };
  const heights: [number, string, number][] = light
    ? [[0, land, 0], [600, mix(land, t.yellow, 0.35), 0.55], [1800, mix(land, t.orange, 0.4), 0.6], [3200, mix(t.background, t.orange, 0.12), 0.8]]
    : [[0, land, 0], [500, dim(mix(land, t.yellow, 0.16)), 0.8], [1700, dim(mix(land, t.yellow, 0.34)), 0.85], [3300, dim(mix(land, ROCK, 0.62)), 0.9]];
  // close in, a coast may never reach the first of those: its colours start at 40 m and join them higher up (#136)
  const low: [number, string, number][] = light
    ? [[0, land, 0], [40, mix(land, t.yellow, 0.22), 0.6], [150, mix(land, t.yellow, 0.4), 0.7], [600, mix(land, t.orange, 0.35), 0.75], ...heights.slice(-2)]
    : [[0, land, 0], [40, dim(mix(land, t.yellow, 0.2)), 0.85], [150, dim(mix(land, t.yellow, 0.35)), 0.9], [600, dim(mix(land, t.yellow, 0.5)), 0.9], ...heights.slice(-2)];
  return { heights, low, rain: rainColour(t), sea: seaFloor(t), shadow: light ? shore : mix(land, t.darker_background, 0.75), light: light ? t.background : mix(land, shore, 0.6) };
}

/** A sea's name: the theme's blue, taken towards the text colour until it reads on the water and over the sea floor.
 * `FLOOR_BANDS`: the trenches are left out, a name seldom stands on one. */
export const SEA_CONTRAST = 4.5;
export const FLOOR_CONTRAST = 3;
export const FLOOR_BANDS = 5;
export function seaName(t: Theme, water: string): string {
  let c = t.blue;
  const floor = seaFloor(t).slice(0, FLOOR_BANDS);
  const reads = () => contrast(c, water) >= SEA_CONTRAST && floor.every((f) => contrast(c, f) >= FLOOR_CONTRAST);
  for (let k = 0.1; !reads() && k <= 1; k += 0.1) c = mix(t.blue, t.bright_foreground, k);
  return c;
}

/** Plane trails by height, red, orange, yellow, green, blue, purple, pink from the ground up (`HEIGHT_BANDS`). Fixed, not the theme's:
 * a theme's orange and yellow are often too near each other to tell apart in a trail, and by day both are brown.
 * By day green, blue and purple are deep: as bright as the water they were lost on it. */
export const heightColours = (t: Theme): string[] =>
  t.mode === 'light' ? ['#d3200f', '#f06a00', '#f5c400', '#0b7a2c', '#1546b8', '#7a22c4', '#e0288f'] : ['#ff5546', '#ff9a2e', '#ffe23d', '#4fdc72', '#4da0ff', '#b46bff', '#ff85d8'];

/** The shadow of a plane or a ship and how much of the map it hides (#125). Night water is dark already, so there it is nearly
 * black and a little stronger. Faint on purpose: at twice this the shadows crowded the planes (owner, 2026-12-25). */
export const mapShadow = (t: Theme): { colour: string; depth: number } =>
  t.mode === 'light' ? { colour: t.bright_foreground, depth: 0.24 } : { colour: mix(t.darker_background, '#000000', 0.6), depth: 0.32 };

/** The colour of a band group; groups from a user's bands file take spare colours in order. */
export function groupHue(t: Theme, groupId: string | undefined, groupIds: string[]): string {
  if (!groupId) return t.accent;
  const named = GROUP_HUES[groupId];
  if (named) return t[named] ?? t.accent;
  const spare = groupIds.filter((g) => !GROUP_HUES[g]).indexOf(groupId);
  return t[SPARE_HUES[Math.max(0, spare) % SPARE_HUES.length]] ?? t.accent;
}

/** Colour stops for the waterfall, from 8 dB under the noise floor (byte 0) to 60 dB over it (255): the classic receiver
 * ramp (gqrx, SDR++) in the theme's colours, so strength reads as hue. Spread evenly, noise (bytes ~25-45) sits in the
 * dark blue, a weak station reaches blue, a strong FM station (~byte 160) orange, and only a very strong one goes white. */
export function waterfallStops(t: Theme): string[] {
  // on paper the same ramp runs from pale to dark, so a strong signal is still the one that stands out
  if (t.mode === 'light') {
    const paper = mix(t.background, t.blue, 0.08);
    return [paper, mix(paper, t.blue, 0.2), mix(paper, t.blue, 0.6), t.blue, t.magenta, t.red, t.orange, mix(t.orange, t.bright_foreground, 0.5), t.bright_foreground];
  }
  const base = t.darker_background;
  return [base, mix(base, t.blue, 0.5), t.blue, t.cyan, t.yellow, t.orange, t.red, mix(t.red, t.bright_foreground, 0.5), t.bright_foreground];
}

/** The waterfall ramp as a CSS gradient for a bar that runs 0..`meterDb` dB above the floor, so a bar and the
 * waterfall show one strength in one colour. Rows put byte 0 at `belowFloorDb` under the floor and 255 at `rangeDb` over it. */
export function rampGradient(stops: string[], meterDb: number, belowFloorDb: number, rangeDb: number): string {
  const full = belowFloorDb + rangeDb;
  const at = (i: number) => (((i / (stops.length - 1)) * full - belowFloorDb) / meterDb) * 100;
  return `linear-gradient(90deg, ${stops.map((c, i) => `${c} ${at(i).toFixed(1)}%`).join(', ')})`;
}

/** 256 RGB entries spread across the stops. */
export function lut(stops: string[]): Uint8ClampedArray {
  const cs = stops.map(rgb);
  const out = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const p = (i / 255) * (cs.length - 1);
    const k = Math.min(cs.length - 2, Math.floor(p));
    const f = p - k;
    for (let j = 0; j < 3; j++) out[i * 3 + j] = cs[k][j] + (cs[k + 1][j] - cs[k][j]) * f;
  }
  return out;
}

export function apply(t: Theme) {
  const r = document.documentElement.style;
  const chart = chartColours(t);
  const v: Record<string, string> = {
    '--ground': t.dark_background,
    '--panel': t.background,
    '--well': t.darker_background,
    '--raise': t.lighter_background,
    '--sel': t.selection,
    '--muted': t.muted,
    '--fg': t.foreground,
    '--fg-dim': t.light_foreground,
    '--fg-bright': t.bright_foreground,
    '--accent': t.accent,
    '--green': t.green,
    '--yellow': t.yellow,
    '--orange': t.orange,
    '--blue': t.blue,
    '--magenta': t.magenta,
    '--cyan': t.cyan,
    '--red': t.red,
    '--on': onHue(t),
    '--shade': t.mode === 'light' ? '0 2px 8px #14304a1f' : '0 2px 8px #0000002e',
    '--map-water': chart.water,
    '--map-land': chart.land,
    '--map-shore': chart.shore,
    '--map-shallow': chart.shallow,
    '--map-road': chart.road,
    '--map-pier': chart.pier,
    '--map-sea': seaName(t, chart.water),
    '--map-airport': airportSign(t).disc,
    '--map-airport-ink': airportSign(t).ink,
    // smoke and wakes
    '--map-foam': t.mode === 'light' ? t.background : t.bright_foreground,
    // how much of its height colour a plane's smoke keeps
    '--map-smoke': t.mode === 'light' ? '95%' : '85%',
    // how much of it is left past the middle of the trail: a bright map takes more of it away
    '--map-smoke-mid': t.mode === 'light' ? '0.62' : '0.45',
    // its shadow: how strong beside a plane's, then what is left past the middle and at the end
    '--map-smoke-shadow': t.mode === 'light' ? '0.5' : '0.6',
    '--map-smoke-shadow-mid': t.mode === 'light' ? '0.2' : '0.45',
    '--map-smoke-shadow-end': t.mode === 'light' ? '0' : '0.12',
    ...Object.fromEntries(heightColours(t).map((c, i) => [`--height-${i + 1}`, c])),
    '--map-shadow': mapShadow(t).colour,
    '--map-shadow-depth': String(mapShadow(t).depth),
  };
  for (const [k, val] of Object.entries(v)) r.setProperty(k, val);
  r.setProperty('color-scheme', t.mode === 'light' ? 'light' : 'dark');
}
