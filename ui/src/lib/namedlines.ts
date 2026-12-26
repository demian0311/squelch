// The equator, the tropics, the polar circles, the prime meridian and the date line on a map in km, each with its name.
import { clip, crossings, type Crossed, type Edge, type Taken } from './places';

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
const DASH_PX = 8;
/** a parallel is drawn this far each way from the view's middle, degrees: more than the widest view near a pole */
const FAR_DEG = 80;
/** where along the part in view a name is tried */
const TRIES = [0.85, 0.15, 0.5, 0.7, 0.3, 0.6, 0.4, 0.78, 0.22, 0.95, 0.05];

export interface NamedLine {
  name: string;
  /** the part in view, km */
  d: string;
  /** the same part as edges, which other names keep clear of */
  edges: Edge[];
  /** keeps the dashes in place on the map while it is dragged, px */
  dash: number;
  /** the middle of its baseline, how far it is turned, and the box it takes; null with no room */
  label: { x: number; y: number; deg: number; box: Taken } | null;
}

/** The lines that cross `view` (left, top, right, bottom in km). `spot` puts a place on the map, `midLon` is the view's middle,
 * `coast` tells whether a shore goes through a box: a line's name keeps clear of shores and of the other lines. */
export function namedLines(midLon: number, spot: (lon: number, lat: number) => { x: number; y: number }, taken: Taken[], view: Taken, kmPerPx: number, coast: Crossed = () => false): NamedLine[] {
  /** the same meridian, the shorter way round from the view's middle */
  const near = (lon: number) => midLon + ((((lon - midLon + 180) % 360) + 360) % 360) - 180;
  const all: [string, Point[]][] = [
    ...PARALLELS.map(([name, lat]): [string, Point[]] => [name, [[midLon - FAR_DEG, lat], [midLon + FAR_DEG, lat]]]),
    ['Prime meridian', [[near(0), 90], [near(0), -90]]],
    ['Date line', DATE_LINE.map(([lon, lat]) => [near(lon), lat])],
  ];
  const found: (Omit<NamedLine, 'label'> & { part: Edge })[] = [];
  for (const [name, points] of all) {
    let d = '';
    let dash = 0;
    let gone = 0;
    let long = 0;
    let part: Edge | null = null;
    const edges: Edge[] = [];
    for (let i = 1; i < points.length; i++) {
      // from one side of the world to the other: the line is far from this view
      if (Math.abs(points[i][0] - points[i - 1][0]) > 180) continue;
      const a = spot(...points[i - 1]);
      const b = spot(...points[i]);
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const c = clip([a.x, a.y, b.x, b.y], view);
      if (c) {
        const [x0, y0, x1, y1] = [a.x + (b.x - a.x) * c[0], a.y + (b.y - a.y) * c[0], a.x + (b.x - a.x) * c[1], a.y + (b.y - a.y) * c[1]];
        edges.push([x0, y0, x1, y1]);
        if (!d) dash = ((gone + length * c[0]) / kmPerPx) % DASH_PX;
        // on from the last piece, so that the dashes go round the corner
        d += `${d && c[0] === 0 ? 'L' : 'M'}${x0} ${y0}L${x1} ${y1}`;
        if (length * (c[1] - c[0]) > long) [long, part] = [length * (c[1] - c[0]), [x0, y0, x1, y1]];
      }
      gone += length;
    }
    if (part) found.push({ name, d, dash, edges, part });
  }
  const used = [...taken];
  return found.map(({ part, ...l }) => {
    const others = crossings(found.flatMap((o) => (o.name === l.name ? [] : o.edges)), view, kmPerPx);
    const label = labelOn(part, l.name, used, view, kmPerPx, (b) => coast(b) || others(b));
    if (label) used.push(label.box);
    return { ...l, label };
  });
}

function labelOn([x0, y0, x1, y1]: Edge, name: string, used: Taken[], view: Taken, kmPerPx: number, crossed: Crossed): NamedLine['label'] {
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
      // square by square along the name: the box of a turned name is mostly empty
      const n = Math.ceil(halfLong / halfTall);
      const along = Array.from({ length: n + 1 }, (_, i) => ((2 * i) / n - 1) * (halfLong - halfTall));
      if (along.some((s) => crossed([x + s * cos - halfTall, y + s * sin - halfTall, x + s * cos + halfTall, y + s * sin + halfTall]))) continue;
      const down = LINE_NAME_PX * 0.35 * kmPerPx;
      return { x: x - sin * down, y: y + cos * down, deg, box };
    }
  return null;
}
