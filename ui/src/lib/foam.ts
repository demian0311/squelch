// The white water behind a ship: torn at its edges, breaking up with age. Owner's pick of four, 2026-12-29 (#147), option 2 of
// https://claude.ai/artifact/51rBpAwqCaJNtMKwbCk8AZ. Shapes, not a picture: they bend along the path the ship sailed and stay
// sharp at any zoom. The pattern is made once and is the same behind every ship.
import { calm, type Run, type Shape } from './plume';

type Point = [number, number];

// ---- the pattern: noise, the same every time ----
const GRAIN = (() => {
  let seed = 11;
  return Float32Array.from({ length: 65536 }, () => (seed = (seed * 16807) % 2147483647) / 2147483647);
})();
const grain = (i: number, j: number) => GRAIN[((j & 255) << 8) | (i & 255)];
function noise(x: number, y: number): number {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [u, v] = [x - i, y - j];
  const [a, b] = [u * u * (3 - 2 * u), v * v * (3 - 2 * v)];
  return (grain(i, j) * (1 - a) + grain(i + 1, j) * a) * (1 - b) + (grain(i, j + 1) * (1 - a) + grain(i + 1, j + 1) * a) * b;
}
const rough = (x: number, y: number) => noise(x, y) * 0.5 + noise(x * 2.1 + 9, y * 2.1) * 0.27 + noise(x * 4.3, y * 4.3 + 5) * 0.15 + noise(x * 8.7, y * 8.7) * 0.08;
/** Threads and cells, as foam is, in place of clouds. */
const lace = (x: number, y: number) => (rough(x, y) - 0.5) * 1.1 + (1 - Math.abs(2 * noise(x * 1.7 + 31, y * 1.7) - 1)) * 0.55 + (1 - Math.abs(2 * noise(x * 3.9, y * 3.9 + 17) - 1)) * 0.35;
const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** How long the pattern is and how wide the hull it was made for, ship lengths. */
const REACH = 2.6;
const HULL = 0.23;
/** How white the water is `u` of the way back (0 to 1) and `o` ship lengths to the side. */
function white(u: number, o: number): number {
  if (u <= 0 || u >= 1) return 0;
  const x = 0.95 + u * REACH;
  const e = Math.abs(o) / (0.068 * (1 + 1.7 * u) * (1 + 0.22 * (noise(x * 7, o > 0 ? 3 : 9) - 0.5)));
  if (e > 1.4) return 0;
  const n = lace(x * 13 + noise(x * 8, o * 8) * 1.2, o * 22 + noise(x * 8 + 5, o * 8) * 1.2);
  const need = 0.18 + 0.75 * u ** 0.7 + 0.5 * smooth(0.35, 1.3, e);
  return smooth(need - 0.05, need + 0.42, n) * (1 - u) ** 0.3;
}
/** The same along the forward hull: `x` ship lengths from the bow. */
function bowWhite(x: number, o: number): number {
  if (x <= 0 || x >= 0.62) return 0;
  const d = Math.abs(o) - 0.118 * Math.min(1, (x / 0.27) ** 0.6) - 0.002 - 0.12 * Math.max(0, x - 0.16) ** 1.5;
  const w = 0.008 + 0.028 * x;
  return smooth(w * 1.4, 0, Math.abs(d)) * smooth(0.35, 0.8, lace(x * 22, o * 30) + 0.25 * (1 - x / 0.62)) * (1 - x / 0.62) ** 0.7;
}

// ---- from the pattern to shapes: the outlines of all that is whiter than a level ----
/** Which sides of a cell an outline goes in and out by, for each set of its corners over the level (1 top left, 2 top right,
 * 4 bottom right, 8 bottom left). Sides: 0 top, 1 right, 2 bottom, 3 left. Holes run the other way round, so they stay open. */
const SIDES: Point[][] = [[], [[3, 0]], [[0, 1]], [[3, 1]], [[1, 2]], [[3, 0], [1, 2]], [[0, 2]], [[3, 2]], [[2, 3]], [[2, 0]], [[0, 1], [2, 3]], [[2, 1]], [[1, 3]], [[1, 0]], [[0, 3]], []];

/** The closed outlines of `f` over `level`, on a grid of `w` by `h` cells of `dx` by `dy` from `x0`, `y0`. `f` is under it at the rim. */
export function outlines(f: (x: number, y: number) => number, level: number, x0: number, y0: number, dx: number, dy: number, w: number, h: number): Point[][] {
  const row = w + 1;
  const v = new Float32Array(row * (h + 1));
  for (let j = 1; j < h; j++) for (let i = 1; i < w; i++) v[j * row + i] = f(x0 + i * dx, y0 + j * dy);
  const next = new Map<number, number>();
  // a side of a cell by its first corner: along the top 2k, down the left 2k + 1
  const side = (i: number, j: number, s: number) => 2 * ((s === 2 ? j + 1 : j) * row + (s === 1 ? i + 1 : i)) + (s === 1 || s === 3 ? 1 : 0);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const k = j * row + i;
      const set = (v[k] > level ? 1 : 0) | (v[k + 1] > level ? 2 : 0) | (v[k + row + 1] > level ? 4 : 0) | (v[k + row] > level ? 8 : 0);
      for (const [a, b] of SIDES[set]) next.set(side(i, j, a), side(i, j, b));
    }
  const at = (id: number): Point => {
    const k = id >> 1;
    const down = id & 1;
    const [a, b] = [v[k], v[k + (down ? row : 1)]];
    const t = (level - a) / (b - a);
    return [x0 + ((k % row) + (down ? 0 : t)) * dx, y0 + (Math.floor(k / row) + (down ? t : 0)) * dy];
  };
  const out: Point[][] = [];
  for (const start of [...next.keys()]) {
    const loop: Point[] = [];
    for (let id = start; next.has(id); ) {
      loop.push(at(id));
      const to = next.get(id)!;
      next.delete(id);
      id = to;
    }
    if (loop.length > 3) out.push(loop);
  }
  return out;
}

/** The whiter, the more of these lie on each other. */
const LEVELS = [0.12, 0.32, 0.55, 0.78];
/** Grids for a ship up to so long on screen, px: a small one has no room for threads. */
const DETAIL = [
  { upTo: 60, cell: 0.03 },
  { upTo: 140, cell: 0.014 },
  { upTo: Infinity, cell: 0.007 },
];
const HALF = 0.28;
const kept = new Map<string, Point[][][]>();
/** The outlines at each level: `u` along, and the side in hull widths. */
function pattern(longPx: number): Point[][][] {
  const { cell } = DETAIL.find((d) => longPx <= d.upTo)!;
  const key = String(cell);
  let p = kept.get(key);
  if (!p) {
    const [w, h] = [Math.ceil(REACH / cell), Math.ceil((2 * HALF) / cell)];
    // threads finer than the grid are lost: what is left of a small ship's foam would be dust
    const f = cell > 0.02 ? (u: number, o: number) => (white(u, o) + white(u, o + cell / 3) + white(u, o - cell / 3) + white(u + cell / 6, o) + white(u - cell / 6, o)) / 3.6 : white;
    p = LEVELS.map((level) => outlines(f, level, 0, -HALF, 1 / w, (2 * HALF) / h, w, h).map((l) => l.map(([u, o]): Point => [u, o / HULL])));
    kept.set(key, p);
  }
  return p;
}

let bow: string[] | null = null;
/** White water along the forward hull, in the units of `DECK`: bow up, 28 wide, 100 long. */
export function bowFoam(): string[] {
  bow ??= [0.2, 0.5, 0.75].map((level) =>
    outlines(bowWhite, level, 0, -0.24, 0.006, 0.004, 104, 120)
      .map((l) => `M${l.map(([x, o]) => `${((o / 0.118) * 14).toFixed(1)} ${(x * 100 - 50).toFixed(1)}`).join('L')}Z`)
      .join(''),
  );
  return bow;
}

// ---- laid along the path ----
/** How far along the path each place is. */
export function lengths(path: { x: number; y: number }[]): number[] {
  const out = [0];
  for (let i = 1; i < path.length; i++) out.push(out[i - 1] + Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y));
  return out;
}

const SAMPLES = 24;
/** The white water behind a moving ship, one path a level, one unit long from the stern (0 0): one gradient round the stern
 * fades it for every ship. `path` from the stern back, `long` how much of it is white, `wide` the hull's width, all in one unit. */
export function whiteWater(path: { x: number; y: number }[], long: number, wide: number, longPx: number): string[] {
  const far = lengths(path);
  const end = far[far.length - 1];
  if (!(long > 0) || !(end > 0)) return [];
  const at = (s: number): Point => {
    const d = Math.min(end, Math.max(0, s));
    let i = 1;
    while (i < far.length - 1 && far[i] < d) i++;
    const t = far[i] > far[i - 1] ? (d - far[i - 1]) / (far[i] - far[i - 1]) : 0;
    return [path[i - 1].x + (path[i].x - path[i - 1].x) * t, path[i - 1].y + (path[i].y - path[i - 1].y) * t];
  };
  // the way over a good stretch: heard places wander by metres
  const spots = Array.from({ length: SAMPLES + 1 }, (_, i) => {
    const s = (i / SAMPLES) * long;
    const [p, a, b] = [at(s), at(s - long * 0.12), at(s + long * 0.12)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(p[0] - path[0].x) / long, (p[1] - path[0].y) / long, (-(b[1] - a[1]) / l) * (wide / long), ((b[0] - a[0]) / l) * (wide / long)];
  });
  const digits = longPx > 140 ? 4 : 3;
  const lay = ([u, o]: Point) => {
    const k = Math.min(SAMPLES - 1, Math.floor(u * SAMPLES));
    const t = u * SAMPLES - k;
    const [a, b] = [spots[k], spots[k + 1]];
    const mix = (n: number) => a[n] + (b[n] - a[n]) * t;
    return `${(mix(0) + mix(2) * o).toFixed(digits)} ${(mix(1) + mix(3) * o).toFixed(digits)}`;
  };
  return pattern(longPx).map((loops) => loops.map((l) => `M${l.map(lay).join('L')}Z`).join(''));
}

/** Bands of the pale water along all of the path. Each starts at the stern and ends farther back than the one before, and they
 * add up: it fades with no step, and with no seam, which bands laid end to end showed. Their widths differ, which softens the edge. */
const BANDS = 14;
const BANDS_LARGE = 5;
/** Not fainter, but fewer: under about this a screen rounds the colour, and white over blue turned green. */
const BAND_OPACITY = 0.02;
export function paleWater(run: Run, kmPerPx: number, wide: number): Shape[] {
  const path = calm(run, kmPerPx);
  const far = lengths(path);
  const end = far[far.length - 1];
  if (path.length < 2 || !(end > 0)) return [];
  // it is gone at its last place as well as at its age: a ship just heard has no cut end
  const age = path.map((m, i) => Math.max(m.age, far[i] / end));
  const digits = Math.max(0, Math.ceil(1 - Math.log10(kmPerPx)));
  const edge = path.map((m, i) => {
    const [a, b] = [path[Math.max(0, i - 1)], path[Math.min(path.length - 1, i + 1)]];
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: m.x, y: m.y, nx: -(b.y - a.y) / l, ny: (b.x - a.x) / l, age: age[i] };
  });
  // far out it is all that shows the path; behind a ship drawn large the same would be a grey strip across the map
  const bands = Math.round(BANDS + (BANDS_LARGE - BANDS) * smooth(10, 40, wide));
  return Array.from({ length: bands }, (_, k) => ((k + 1) / bands) ** 1.4).flatMap((to, k) => {
    // a stretch from before a time not heard is old already where it starts
    if (edge[0].age >= to) return [];
    const px = 0.55 * wide * (0.35 + 0.65 * ((k * 0.618) % 1));
    const [l, r] = [[] as string[], [] as string[]];
    const put = (e: (typeof edge)[number]) => {
      // wider with age, and round at its end
      const half = px * (1 + 0.9 * e.age) * Math.sqrt(Math.max(0, 1 - (e.age / to) ** 6)) * kmPerPx;
      l.push(`${(e.x + e.nx * half).toFixed(digits)} ${(e.y + e.ny * half).toFixed(digits)}`);
      r.push(`${(e.x - e.nx * half).toFixed(digits)} ${(e.y - e.ny * half).toFixed(digits)}`);
    };
    for (let i = 0; i < edge.length; i++) {
      const e = edge[i];
      if (e.age <= to) {
        put(e);
        continue;
      }
      const a = edge[i - 1];
      const t = (to - a.age) / (e.age - a.age);
      put({ x: a.x + (e.x - a.x) * t, y: a.y + (e.y - a.y) * t, nx: e.nx, ny: e.ny, age: to });
      break;
    }
    return [{ d: `M${l.join('L')}L${r.reverse().join('L')}Z`, fill: 'var(--map-foam)', opacity: BAND_OPACITY }];
  });
}
