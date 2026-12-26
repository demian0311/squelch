// The equator, the tropics, the polar circles, the prime meridian and the date line on a map in km, each with its name.
import type { Taken } from './places';

type Point = [number, number];
/** The tilt of the earth, degrees (2026; it changes by 0.013 in a century). */
const TILT = 23.436;
/** Natural Earth's date line (public domain), without the points that turn it by next to nothing. */
const DATE_LINE: Point[] = [
  [180, 90], [180, 75], [-169, 68], [-169, 65.5], [-173.18, 63.37], [-180, 59.5], [170, 53], [179.19, 48.42], [180, 48], [180, -2.51], [-158.49, -2.51],
  [-158.49, -0.23], [-160.64, 1.5], [-160.64, 4.94], [-155.53, 4.94], [-150, -9.91], [-150, -11.65], [-154.57, -11.65], [-156.08, -5.84],
  [-169.4, -5.84], [-170.99, -9.43], [-171, -13.97], [-172.5, -15], [-172.5, -45], [-180, -51], [180, -90],
];
const PARALLELS: [string, number][] = [
  ['Equator', 0],
  ['Tropic of Cancer', TILT],
  ['Tropic of Capricorn', -TILT],
  ['Arctic Circle', 90 - TILT],
  ['Antarctic Circle', TILT - 90],
];

export const LINE_NAME_PX = 12;
const CHAR = 0.6;
/** from the line to the middle of its name, px */
const OFF_PX = 10;
const EDGE_PX = 8;
/** `stroke-dasharray` of the line, one round, px */
const DASH_PX = 16;
/** a parallel is drawn this far each way from the view's middle, degrees: more than the widest view near a pole */
const FAR_DEG = 80;
/** where along the part in view a name is tried */
const TRIES = [0.85, 0.15, 0.5, 0.7, 0.3];

export interface NamedLine {
  name: string;
  /** the part in view, km */
  d: string;
  /** keeps the dashes in place on the map while it is dragged, px */
  dash: number;
  /** the middle of its baseline, how far it is turned, and the box it takes; null with no room */
  label: { x: number; y: number; deg: number; box: Taken } | null;
}

/** The piece of a–b inside the box as shares of its length, or null. */
function clip(a: { x: number; y: number }, b: { x: number; y: number }, v: Taken): [number, number] | null {
  let [t0, t1] = [0, 1];
  for (const [p, q] of [[a.x - b.x, a.x - v[0]], [b.x - a.x, v[2] - a.x], [a.y - b.y, a.y - v[1]], [b.y - a.y, v[3] - a.y]]) {
    if (!p) {
      if (q < 0) return null;
    } else if (p < 0) t0 = Math.max(t0, q / p);
    else t1 = Math.min(t1, q / p);
  }
  return t0 < t1 ? [t0, t1] : null;
}

/** The lines that cross `view` (left, top, right, bottom in km). `spot` puts a place on the map, `midLon` is the view's middle. */
export function namedLines(midLon: number, spot: (lon: number, lat: number) => { x: number; y: number }, taken: Taken[], view: Taken, kmPerPx: number): NamedLine[] {
  /** the same meridian, the shorter way round from the view's middle */
  const near = (lon: number) => midLon + ((((lon - midLon + 180) % 360) + 360) % 360) - 180;
  const all: [string, Point[]][] = [
    ...PARALLELS.map(([name, lat]): [string, Point[]] => [name, [[midLon - FAR_DEG, lat], [midLon + FAR_DEG, lat]]]),
    ['Prime meridian', [[near(0), 90], [near(0), -90]]],
    ['Date line', DATE_LINE.map(([lon, lat]) => [near(lon), lat])],
  ];
  const used = [...taken];
  const out: NamedLine[] = [];
  for (const [name, points] of all) {
    let d = '';
    let dash = 0;
    let gone = 0;
    let long = 0;
    let part: [number, number, number, number] | null = null;
    for (let i = 1; i < points.length; i++) {
      // from one side of the world to the other: the line is far from this view
      if (Math.abs(points[i][0] - points[i - 1][0]) > 180) continue;
      const a = spot(...points[i - 1]);
      const b = spot(...points[i]);
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const c = clip(a, b, view);
      if (c) {
        const [x0, y0, x1, y1] = [a.x + (b.x - a.x) * c[0], a.y + (b.y - a.y) * c[0], a.x + (b.x - a.x) * c[1], a.y + (b.y - a.y) * c[1]];
        if (!d) dash = ((gone + length * c[0]) / kmPerPx) % DASH_PX;
        // on from the last piece, so that the dashes go round the corner
        d += `${d && c[0] === 0 ? 'L' : 'M'}${x0} ${y0}L${x1} ${y1}`;
        if (length * (c[1] - c[0]) > long) [long, part] = [length * (c[1] - c[0]), [x0, y0, x1, y1]];
      }
      gone += length;
    }
    if (!part) continue;
    const label = labelOn(part, name, used, view, kmPerPx);
    if (label) used.push(label.box);
    out.push({ name, d, dash, label });
  }
  return out;
}

function labelOn([x0, y0, x1, y1]: [number, number, number, number], name: string, used: Taken[], view: Taken, kmPerPx: number): NamedLine['label'] {
  let deg = (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI;
  // never upside down
  if (deg > 90) deg -= 180;
  else if (deg <= -90) deg += 180;
  const [cos, sin] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  const halfLong = (name.length * LINE_NAME_PX * CHAR * kmPerPx) / 2;
  const halfTall = (LINE_NAME_PX / 2) * kmPerPx;
  const w = halfLong * Math.abs(cos) + halfTall * Math.abs(sin);
  const h = halfLong * Math.abs(sin) + halfTall * Math.abs(cos);
  const edge = EDGE_PX * kmPerPx;
  for (const side of [-1, 1])
    for (const t of TRIES) {
      const off = side * OFF_PX * kmPerPx;
      // near an edge it moves in along the line, so it stands whole in view
      const length = Math.hypot(x1 - x0, y1 - y0);
      const room = (halfLong + edge) / length;
      if (room > 0.5) return null;
      const k = Math.max(room, Math.min(1 - room, t));
      const x = x0 + (x1 - x0) * k - sin * off;
      const y = y0 + (y1 - y0) * k + cos * off;
      const box: Taken = [x - w, y - h, x + w, y + h];
      if (box[0] < view[0] || box[1] < view[1] || box[2] > view[2] || box[3] > view[3]) continue;
      if (used.some((u) => box[0] < u[2] && box[2] > u[0] && box[1] < u[3] && box[3] > u[1])) continue;
      const down = LINE_NAME_PX * 0.35 * kmPerPx;
      return { x: x - sin * down, y: y + cos * down, deg, box };
    }
  return null;
}
