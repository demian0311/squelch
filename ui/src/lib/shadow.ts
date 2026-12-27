// The shadows planes and ships cast on their maps: they point away from the sun, at night from the moon, and grow with height.
// Issue "Airplanes and Ships maps: shadows from the sun, to show altitude and ship height" (#125),
// mockup https://claude.ai/artifact/Q86i6zXcdGzWtedq6FA1tb, option 1: the real direction, the distance shortened.
import { moonAt } from './moon';
import { DECK, DECK_LONG, DECK_WIDE } from './shipart';
import type { Family } from './ships';
import { sunAt, type InSky } from './sun';

const RAD = Math.PI / 180;
/** The sun and the moon are asked for again this often: they move a quarter of a degree in the time. */
export const MINUTE_MS = 60_000;

export interface Light {
  /** compass direction shadows point to, degrees */
  bearing: number;
  /** the same on a map with north up: east and south, 1 long */
  x: number;
  y: number;
  /** a real shadow's length over the height of what casts it */
  stretch: number;
  /** 0 to 1: a low sun casts a faint one, and the moon a fainter one, by how much of it is lit */
  strength: number;
}

function from({ altitude, bearing: at }: InSky, bright: number): Light {
  const bearing = (at + 180) % 360;
  return { bearing, x: Math.sin(bearing * RAD), y: -Math.cos(bearing * RAD), stretch: 1 / Math.tan(altitude * RAD), strength: bright * Math.min(1, 0.35 + altitude / 14) };
}

/** A full moon's shadow against the sun's: far stronger than the real one, which would not show. */
const MOON = 0.8;
/** The moon takes over by the time the sun is this far down, degrees: before that the sky is too bright for its shadows. */
const DUSK_DEG = 8;
/** A shadow fainter than this is not drawn: a thin crescent. */
const FAINTEST = 0.05;
/** The light at a place and time: the sun while it is up, then the moon. Null with both down or the moon new: no shadows. */
export function lightAt(lat: number, lon: number, ms: number): Light | null {
  const sun = sunAt(lat, lon, ms);
  if (sun.altitude > 0) return from(sun, 1);
  const moon = moonAt(lat, lon, ms);
  if (moon.altitude <= 0) return null;
  const light = from(moon, MOON * moon.lit * Math.min(1, -sun.altitude / DUSK_DEG));
  return light.strength < FAINTEST ? null : light;
}

/** The nearest a shadow lies, px: its far side clears the dark edge round what casts it. */
const LEAST_PX = 3;
/** How much the light's height moves a shadow, the same for planes and ships: less than it really does, so a low sun does not
 * throw them across the map. */
const reach = (l: Light) => Math.min(1.35, Math.max(0.7, 0.55 + 0.35 * l.stretch));

/** A plane's shadow is drawn this much smaller than the plane, so it is not taken for another one. */
export const PLANE_SHADOW = 0.85;
/** Above this a plane's shadow goes no farther. */
const TOP_FT = 40_000;
/** How far a plane's shadow lies from it, px, by its height above the land (above the sea while the land's is not known): the real distance is miles, among other planes. Null when its height is not known. */
export function planeShadowPx(alt_ft: number | null | undefined, l: Light, landFt: number | null = null): number | null {
  if (alt_ft === null || alt_ft === undefined) return null;
  const high = Math.sqrt(Math.min(1, Math.max(0, alt_ft - (landFt ?? 0)) / TOP_FT));
  return (LEAST_PX + 22 * high) * reach(l);
}

type Point = [number, number];
type Block = [half: number, from: number, to: number];
/** Ships do not send their height. A guess, as a share of the length: the hull, then what stands on it and how high its top is.
 * What stands on it is the number of the `DECK` layer that draws it, or a block: half its width, where it starts and ends (`DECK` units). */
const TALL: Record<Family, { hull: number; on: [what: number | Block, top: number][] }> = {
  passenger: { hull: 0.06, on: [[2, 0.15], [6, 0.18]] },
  fast: { hull: 0.1, on: [[1, 0.2]] },
  cargo: { hull: 0.05, on: [[[11, -34, 25], 0.11], [[13, 27, 35], 0.16]] },
  tanker: { hull: 0.05, on: [[[12, 27, 36], 0.15]] },
  tug: { hull: 0.12, on: [[2, 0.4]] },
  patrol: { hull: 0.08, on: [[1, 0.2], [[1, -2, 0], 0.35]] },
  sail: { hull: 0.08, on: [[[1.5, -38, 40], 0.3], [[1.5, -9, -6], 1.1]] },
  motor: { hull: 0.1, on: [[1, 0.25]] },
  service: { hull: 0.1, on: [[1, 0.25]] },
  fishing: { hull: 0.12, on: [[2, 0.3], [[1, -2, 0], 0.5]] },
  other: { hull: 0.06, on: [[[11, -44, -30], 0.2], [[2, -14, 26], 0.3]] },
  unknown: { hull: 0.08, on: [] },
};

/** Straight steps a hull's curve is cut into: smooth at the map's closest zoom. */
const STEPS = 8;
/** The points along one shape's path of M L H V C Q commands, absolute or relative, its curves cut into steps. A curve's handles lie outside it, so they are not points: as points they show past the hull on the sun's side. */
export function outline(d: string): Point[] {
  const out: Point[] = [];
  let at: Point = [0, 0];
  for (const [, letter, args] of d.matchAll(/([A-Z])([^A-Z]*)/gi)) {
    const v = (args.match(/-?[\d.]+/g) ?? []).map(Number);
    const c = letter.toUpperCase();
    const own = c === letter;
    if (c === 'H') out.push((at = [v[0] + (own ? 0 : at[0]), at[1]]));
    else if (c === 'V') out.push((at = [at[0], v[0] + (own ? 0 : at[1])]));
    else {
      const each = c === 'C' ? 6 : c === 'Q' ? 4 : 2;
      for (let i = 0; i + each <= v.length; i += each) {
        const [x, y] = own ? [0, 0] : at;
        const bend: Point[] = [at];
        for (let j = i; j < i + each; j += 2) bend.push([v[j] + x, v[j + 1] + y]);
        if (each > 2) for (let n = 1; n < STEPS; n++) out.push(along(bend, n / STEPS));
        out.push((at = bend[bend.length - 1]));
      }
    }
  }
  return out;
}

/** The point a share of the way along a curve, given its ends and handles. */
function along(bend: Point[], t: number): Point {
  let p = bend;
  while (p.length > 1) p = p.slice(1).map(([x, y], i): Point => [p[i][0] + (x - p[i][0]) * t, p[i][1] + (y - p[i][1]) * t]);
  return p[0];
}

/** The band stretched round the points, always the same way round, so overlapping ones fill as one. */
function around(pts: Point[]): Point[] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: Point[]) => {
    const h: Point[] = [];
    for (const c of list) {
      while (h.length > 1) {
        const [a, b] = h.slice(-2);
        if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0) break;
        h.pop();
      }
      h.push(c);
    }
    return h.slice(0, -1);
  };
  return [...half(p), ...half([...p].reverse())];
}

/** Each hull in parts with no hollows, because `around` fills a hollow: the fast ferry is two hulls and the deck between them. */
const HULL = Object.fromEntries(
  Object.entries(DECK).map(([f, layers]) => {
    const pts = outline(layers[0].d);
    return [f, f === 'fast' ? [pts.filter(([x]) => x < 0), pts.filter(([x]) => x > 0), pts.filter(([x, y]) => Math.abs(x) <= 5 && y >= -30 && y <= 44)] : [pts]];
  }),
) as Record<Family, Point[][]>;

/** All that casts a shadow on each kind of ship, with the height of its top. */
const CAST = Object.fromEntries(
  Object.entries(TALL).map(([f, { hull, on }]) => [
    f,
    [
      ...HULL[f as Family].map((pts) => ({ pts, top: hull })),
      ...on.map(([what, top]) => {
        if (typeof what === 'number') return { pts: outline(DECK[f as Family][what].d), top };
        const [half, from, to] = what;
        return { pts: [[-half, from], [half, from], [half, to], [-half, to]] as Point[], top };
      }),
    ],
  ]),
) as Record<Family, { pts: Point[]; top: number }[]>;

/** A ship's shadow as one path in px, its middle at 0, 0 and its bow up, so it is turned as the ship is. Drawn out from the
 * hull, because a ship stands on the water. */
export function shipShadow(art: Family, size: { long: number; wide: number }, facing: number, l: Light): string {
  const a = (l.bearing - facing) * RAD;
  return CAST[art]
    .map(({ pts, top }) => {
      const far = (LEAST_PX + size.long * top) * reach(l);
      const foot = pts.map(([x, y]): Point => [(x * size.wide) / DECK_WIDE, (y * size.long) / DECK_LONG]);
      const cast = foot.map(([x, y]): Point => [x + Math.sin(a) * far, y - Math.cos(a) * far]);
      return `M${around([...foot, ...cast]).map((p) => p.map((v) => Math.round(v * 100) / 100).join(' ')).join('L')}Z`;
    })
    .join('');
}

const EDGE = Object.fromEntries(Object.entries(DECK).map(([f, layers]) => [f, outline(layers[0].d)])) as Record<Family, Point[]>;
/** How far from a ship's middle its hull ends, px, `off` degrees clockwise of its bow. The last edge that way: between a ferry's two bows is still the ferry. */
export function hullEnd(art: Family, size: { long: number; wide: number }, off: number): number {
  const [dx, dy] = [Math.sin(off * RAD), -Math.cos(off * RAD)];
  const pts = EDGE[art].map(([x, y]): Point => [(x * size.wide) / DECK_WIDE, (y * size.long) / DECK_LONG]);
  // each point as how far along the way out and how far to its side: an edge that changes side is crossed
  const turned = pts.map(([x, y]) => ({ out: x * dx + y * dy, side: x * dy - y * dx }));
  let end = 0;
  turned.forEach((a, i) => {
    const b = turned[(i + 1) % turned.length];
    if (a.side > 0 === b.side > 0) return;
    end = Math.max(end, a.out + ((b.out - a.out) * a.side) / (a.side - b.side));
  });
  return end;
}
