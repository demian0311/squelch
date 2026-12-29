// The exhaust behind a plane: sharp lines from the engines that break into flat round puffs, which grow, thin out and fade
// to nothing at the oldest place heard, however short the trail. The same flat shapes, paler rim and fade as the bubbles
// behind a ship (`foam.ts`). Nothing blurs or moves (page cost). Issue "Maps: smoke behind planes, wakes behind ships"
// (#147), mockup https://claude.ai/artifact/DBmNtyVXr3xPAH95Yc2yDV, option 1.

/** One place on the path, map km; `age` 0 at the craft to 1 where the trail is gone. */
export interface Mark {
  x: number;
  y: number;
  age: number;
  /** colour of the stretch from here back to the next older mark */
  color: string;
}
/** An unbroken stretch of path, newest first. */
export type Run = Mark[];

export interface Shape {
  d: string;
  /** the path's own colour: the map makes the gradient of it */
  color: string;
  opacity: number;
}
export interface Plume {
  /** those that lie lowest first */
  shapes: Shape[];
  colors: string[];
  /** what casts the shadow: the same shapes without rims, one path to each opacity, so where two colours meet it is no darker */
  shadow: { d: string; opacity: number }[];
  /** the fade runs round this place, to this far, km; null: no fade */
  fade: { x: number; y: number; r: number } | null;
}

/** Places nearer than this on screen are one: a jet's 15 minutes are hundreds. */
const THIN_PX = 5;
/** A corner cut or a point left out may move the path this far on screen. */
const TRUE_PX = 0.4;
const MOST_BENDS = 8;

/** A zoom makes a new plume only at each of these steps, not in every frame: widths are off by less than a tenth. */
export const plumeScale = (kmPerPx: number) => 2 ** (Math.round(Math.log2(kmPerPx) * 4) / 4);

function thin(run: Run, kmPerPx: number): Run {
  const out = [run[0]];
  for (let i = 1; i < run.length; i++) {
    const last = out[out.length - 1];
    const p = run[i];
    // a new colour starts where it starts, and the end stays the end
    if (i === run.length - 1 || p.color !== last.color || Math.hypot(p.x - last.x, p.y - last.y) >= THIN_PX * kmPerPx) out.push(p);
  }
  return out;
}

const unit = (x: number, y: number): [number, number] => {
  const l = Math.hypot(x, y);
  return l ? [x / l, y / l] : [0, 0];
};
/** Which way the path goes at a mark: between the ways in and out of it, however long each is. */
function way(run: Run, i: number): [number, number] {
  const p = run[i];
  const a = run[i - 1] ?? p;
  const b = run[i + 1] ?? p;
  const [ax, ay] = unit(p.x - a.x, p.y - a.y);
  const [bx, by] = unit(b.x - p.x, b.y - p.y);
  return unit(ax + bx, ay + by);
}

/** Curves in place of corners, through every mark. A bend never reaches past its own stretch, however uneven they are. */
function bend(run: Run, kmPerPx: number): Run {
  const out: Run = [];
  for (let i = 0; i < run.length - 1; i++) {
    const [a, b] = [run[i], run[i + 1]];
    out.push(a);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const [p, q] = [way(run, i), way(run, i + 1)];
    // how far a straight line would be off, and so how many pieces the curve needs
    const off = (len * Math.hypot(q[0] - p[0], q[1] - p[1])) / 8;
    const n = Math.min(MOST_BENDS, Math.ceil(Math.sqrt(off / (TRUE_PX * kmPerPx))));
    if (n < 2) continue;
    for (let k = 1; k < n; k++) {
      const t = k / n;
      const h = t * t * (3 - 2 * t);
      const ha = t * (1 - t) * (1 - t) * len;
      const hb = t * t * (t - 1) * len;
      out.push({ x: a.x + (b.x - a.x) * h + p[0] * ha + q[0] * hb, y: a.y + (b.y - a.y) * h + p[1] * ha + q[1] * hb, age: a.age + (b.age - a.age) * t, color: a.color });
    }
  }
  out.push(run[run.length - 1]);
  return out;
}

/** Only the marks that shape the path and those where its colour changes: most of a flight is straight. */
function spare(run: Run, kmPerPx: number): Run {
  const keep = new Uint8Array(run.length);
  const last = run.length - 1;
  const between = (from: number, to: number) => {
    const [a, b] = [run[from], run[to]];
    const [ux, uy] = unit(b.x - a.x, b.y - a.y);
    let [far, at] = [TRUE_PX * kmPerPx, 0];
    for (let i = from + 1; i < to; i++) {
      const [x, y] = [run[i].x - a.x, run[i].y - a.y];
      const d = ux || uy ? Math.abs(x * uy - y * ux) : Math.hypot(x, y);
      if (d > far) [far, at] = [d, i];
    }
    if (!at) return;
    keep[at] = 1;
    between(from, at);
    between(at, to);
  };
  let from = 0;
  keep[0] = keep[last] = 1;
  for (let i = 1; i <= last; i++) {
    if (i < last && run[i].color === run[i - 1].color) continue;
    keep[i] = 1;
    between(from, i);
    from = i;
  }
  return run.filter((_, i) => keep[i]);
}

/** Where a jet's two trails lie to each side, px, for a plane drawn at its usual size. */
const ENGINE_PX = 3.1;
/** Half a line's width at the engine, px. */
const LINE_JET = 1.15;
const LINE_ONE = 1.5;
/** The lines are whole over this much of the trail, and gone `MELT` later; the puffs begin a little before. */
const LINES = 0.24;
const MELT = 0.1;
const PUFFS = LINES * 0.75;
/** Over this much of their part the puffs grow out of the lines. */
const SWELL = 0.35;
/** The size of a puff where they begin, and how much larger the largest is, px. */
const SMALL = 1.7;
const GROW = 3.2;
/** A rim is this much larger, and this strong, as behind the ships. */
const RIM = 1.55;
const UNDER = 0.3;
const OVER = 0.92;
/** The last puffs, which lie apart, also fade by step: behind a plane that circles, the round fade alone would leave them. */
const TAIL = 0.8;
const TAIL_STEPS = [0.7, 0.4, 0.15];
/** Trails shorter on screen than `SHORT_PX` have smaller puffs; longer than `LONG_PX` larger ones, or close in there are thousands. */
const SHORT_PX = 150;
const LONG_PX = 500;
const LINE_PARTS = 16;

const smooth = (t: number) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};
/** How large puffs are for a trail this long on screen. */
const swell = (px: number) => (px < SHORT_PX ? Math.max(0.5, px / SHORT_PX) : px > LONG_PX ? (px / LONG_PX) ** 0.7 : 1);

/** `scale` 1 for a plane drawn at its usual size; `tail` px from its middle to where the exhaust begins. */
export function smoke(runs: Run[], kmPerPx: number, scale: number, jet: boolean, tail: number): Plume {
  const paths = runs.filter((r) => r.length > 1).map((r) => spare(bend(thin(r, kmPerPx), kmPerPx), kmPerPx));
  const none: Plume = { shapes: [], colors: [], shadow: [], fade: null };
  if (!paths.length) return none;
  // how far back along the trail each mark is, px; a stretch not heard counts for nothing
  let total = 0;
  const far = paths.map((p) => p.map((m, i) => (total += i ? Math.hypot(m.x - p[i - 1].x, m.y - p[i - 1].y) / kmPerPx : 0)));
  const last = paths[paths.length - 1];
  // a past flight has no ages: lines all the way, as strong at both ends
  const flown = last[last.length - 1].age === 0;
  const start = flown ? 0 : Math.min(tail * scale, total / 2);
  const long = total - start;
  if (!(long > 0)) return none;
  const big = scale * swell(long / scale);
  const sides = jet ? [-1, 1] : [0];
  /** half a line's width, px, a share `u` of the way back */
  const wide = (u: number) => (jet ? LINE_JET : LINE_ONE) * scale + (0.9 * big * u) / LINES;
  // a plane not heard for a while: its whole trail goes, not only the end
  const fresh = 1 - Math.min(1, paths[0][0].age);

  const digits = Math.max(0, Math.ceil(1 - Math.log10(kmPerPx)));
  const f = (km: number) => km.toFixed(digits);
  const found = new Map<string, { color: string; layer: number; step: number; d: string }>();
  const add = (layer: number, color: string, step: number, d: string) => {
    const key = `${layer} ${step} ${color}`;
    const had = found.get(key);
    if (had) had.d += d;
    else found.set(key, { color, layer, step, d });
  };

  paths.forEach((path, n) => {
    const at = far[n];
    const end = at[at.length - 1];
    let i = 1;
    /** the place `s` px back, which way the path goes there and its colour; `s` only grows within a walk */
    const place = (s: number) => {
      while (i < path.length - 1 && at[i] < s) i++;
      const [a, b] = [path[i - 1], path[i]];
      const t = at[i] > at[i - 1] ? (s - at[i - 1]) / (at[i] - at[i - 1]) : 0;
      const [ux, uy] = unit(b.x - a.x, b.y - a.y);
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, ux, uy, color: a.color };
    };

    const stop = flown ? end : Math.min(end, start + long * (LINES + MELT));
    const from = Math.max(start, at[0]);
    if (from < stop) {
      const spots = at.filter((s) => s > from && s < stop);
      if (!flown) for (let k = 1; k < LINE_PARTS; k++) spots.push(from + ((stop - from) * k) / LINE_PARTS);
      spots.push(from, stop);
      spots.sort((a, b) => a - b);
      i = 1;
      const on = spots.map((s) => ({ s, ...place(s) }));
      const half = (s: number) => {
        const u = flown ? 0 : (s - start) / long;
        return wide(u) * (1 - smooth((u - LINES) / MELT));
      };
      for (const side of sides) {
        const off = (s: number) => side * ENGINE_PX * scale * (flown ? 1 : 1 - 0.3 * smooth((s - start) / long / LINES));
        // one ribbon to a colour; counter-clockwise as the puffs are, or where they overlap there would be holes
        for (let k = 0; k < on.length - 1; ) {
          // a spot on a mark has the colour of the stretch before it
          const color = on[k + 1].color;
          const first = k;
          do k++;
          while (k < on.length - 1 && on[k + 1].color === color);
          for (const [layer, more] of [[0, RIM], [1, 1]]) {
            const [left, right] = [[] as string[], [] as string[]];
            for (let j = first; j <= k; j++) {
              const { s, x, y, ux, uy } = on[j];
              const [l, r] = [(off(s) + half(s) * more) * kmPerPx, (off(s) - half(s) * more) * kmPerPx];
              left.push(`${f(x - uy * l)} ${f(y + ux * l)}`);
              right.push(`${f(x - uy * r)} ${f(y + ux * r)}`);
            }
            add(layer, color, 0, `M${left.join('L')}L${right.reverse().join('L')}Z`);
          }
        }
      }
    }
    if (flown) return;

    for (const side of sides) {
      // the same scatter for every plane and at every look, or they would jump
      let seed = 23 + side * 7;
      const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      i = 1;
      for (let s = start + long * PUFFS; s < end; ) {
        const v = ((s - start) / long - PUFFS) / (1 - PUFFS);
        const full = big * (SMALL + GROW * smooth(v / 0.5) - GROW * smooth((v - 0.5) / 0.5));
        // the first are no wider than the line they come from
        const line = wide(PUFFS + v * (1 - PUFFS));
        const size = line < full ? line + (full - line) * smooth(v / SWELL) : full;
        const r = Math.max(0.7 * scale, size * (0.65 + 0.7 * chance()));
        const off = side * ENGINE_PX * scale * (1 - 0.75 * smooth(v / 0.45)) + (chance() - 0.5) * (scale + 13 * big * v);
        const step = v < TAIL ? 0 : 1 + Math.min(TAIL_STEPS.length - 1, Math.floor(((v - TAIL) / (1 - TAIL)) * TAIL_STEPS.length));
        if (s >= at[0]) {
          const p = place(s);
          const [x, y] = [p.x - p.uy * off * kmPerPx, p.y + p.ux * off * kmPerPx];
          for (const [layer, more] of [[0, RIM], [1, 1]]) {
            const [a, b] = [f(r * more * kmPerPx), f(2 * r * more * kmPerPx)];
            add(layer, p.color, step, `M${f(x - r * more * kmPerPx)} ${f(y)}a${a} ${a} 0 1 0 ${b} 0a${a} ${a} 0 1 0 -${b} 0z`);
          }
        }
        s += Math.max(1.1 * scale, size) * ((jet ? 0.75 : 0.5) + 3.4 * v * v) * (0.7 + 0.6 * chance());
      }
    }
  });

  const { x, y } = paths[0][0];
  const strength = (full: number, step: number) => Math.round(full * fresh * (step ? TAIL_STEPS[step - 1] : 1) * 1000) / 1000;
  const parts = [...found.values()].sort((a, b) => a.layer - b.layer || b.step - a.step);
  const shapes = parts.map(({ d, color, layer, step }) => ({ d, color, opacity: strength(layer ? OVER : UNDER, step) }));
  const cast = new Map<number, string>();
  for (const { d, layer, step } of parts) if (layer) cast.set(step, (cast.get(step) ?? '') + d);
  return {
    shapes,
    colors: [...new Set(shapes.map((s) => s.color))],
    shadow: [...cast].map(([step, d]) => ({ d, opacity: strength(1, step) })),
    fade: flown ? null : { x, y, r: Math.max(...paths.flat().map((m) => Math.hypot(m.x - x, m.y - y))) || kmPerPx },
  };
}
