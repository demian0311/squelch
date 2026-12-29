// What a craft leaves behind it: smoke behind a plane, foam behind a ship. Flat bands along the path it took, wider and
// fainter with age. No blur and nothing that moves (page cost). Issue "Maps: smoke behind planes, wakes behind ships" (#147),
// mockup https://claude.ai/artifact/MeLJ3gwXJi7Q9VcbzGQL4V, option 1.

/** One place on the path, map km; `age` 0 at the craft to 1 where the plume is gone. */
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
  fill: string;
  opacity: number;
}

/** One band of a plume. Lengths in px, `u` the age. */
export interface Strand {
  half: (u: number) => number;
  /** how far to the side of the path */
  off?: (u: number) => number;
  /** strength at the craft */
  opacity: number;
  /** in place of the path's own colours */
  fill?: string;
}

/** The fade goes down in this many steps: each is a shape or more per craft. */
export const FADE_STEPS = 8;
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

const stepOf = (age: number, steps: number) => Math.min(steps - 1, Math.floor(age * steps));

/** The path cut where a step of the fade begins, so a long stretch fades too. */
function cut(run: Run, steps: number): Run {
  const out = [run[0]];
  for (let i = 1; i < run.length; i++) {
    const [a, b] = [run[i - 1], run[i]];
    for (let s = stepOf(a.age, steps) + 1; s <= stepOf(b.age, steps); s++) {
      const age = s / steps;
      const t = (age - a.age) / (b.age - a.age);
      if (t < 1) out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, age, color: a.color });
    }
    out.push(b);
  }
  return out;
}

/** Only the marks that shape the path, and those where its colour or its step of the fade changes: most of a flight is straight. */
function spare(run: Run, kmPerPx: number, steps: number): Run {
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
    if (i < last && run[i].color === run[i - 1].color && stepOf(run[i].age, steps) === stepOf(run[i - 1].age, steps)) continue;
    keep[i] = 1;
    between(from, i);
    from = i;
  }
  return run.filter((_, i) => keep[i]);
}

/** Strength in a step of the fade, 1 at the craft. */
export const strength = (step: number, steps = FADE_STEPS) => (1 - step / steps) ** 1.25;

/** The shapes of a plume, those that lie lowest first. */
export function plume(run: Run, kmPerPx: number, strands: Strand[], steps = FADE_STEPS): Shape[] {
  if (run.length < 2) return [];
  const path = spare(cut(bend(thin(run, kmPerPx), kmPerPx), steps), kmPerPx, steps);
  const side = path.map((_, i) => way(path, i));
  // digits enough for a tenth of a px
  const digits = Math.max(0, Math.ceil(1 - Math.log10(kmPerPx)));
  const at = (i: number, px: number) => `${(path[i].x - side[i][1] * px * kmPerPx).toFixed(digits)} ${(path[i].y + side[i][0] * px * kmPerPx).toFixed(digits)}`;
  // one path for all that look the same, so two strands cost no more than one
  const out = new Map<string, Shape>();
  for (const s of strands) {
    for (let i = 0; i < path.length - 1; ) {
      const step = stepOf(path[i].age, steps);
      const fill = s.fill ?? path[i].color;
      const [left, right] = [[] as string[], [] as string[]];
      const put = (k: number) => {
        const [mid, half] = [s.off?.(path[k].age) ?? 0, s.half(path[k].age)];
        left.push(at(k, mid + half));
        right.push(at(k, mid - half));
      };
      put(i);
      do put(++i);
      while (i < path.length - 1 && stepOf(path[i].age, steps) === step && (s.fill ?? path[i].color) === fill);
      const opacity = Math.round(s.opacity * strength(step, steps) * 1000) / 1000;
      const key = `${fill} ${opacity}`;
      const d = `M${left.join('L')}L${right.reverse().join('L')}Z`;
      const had = out.get(key);
      if (had) had.d += d;
      else out.set(key, { d, fill, opacity });
    }
  }
  return [...out.values()];
}

const FOAM = 'var(--map-foam)';
const tinted = (c: string) => `color-mix(in srgb, ${c} 80%, ${FOAM})`;
const tints = new Map<string, string>();
const tintOf = (c: string) => tints.get(c) ?? (tints.set(c, tinted(c)), tints.get(c)!);

/** Where a jet's two trails lie to each side, px, for a plane drawn at its usual size. */
const ENGINE_PX = 3.2;
/** Smoke in a pale height colour, over a faint white band: on a day chart the blue heights are lost on the water without it. */
export function smoke(run: Run, kmPerPx: number, scale: number, jet: boolean): Shape[] {
  const strand = (o: number, m: number, opacity: number): Strand => ({ half: (u) => scale * m * (0.9 + 3.6 * u), off: (u) => scale * o * (1 - 0.35 * u), opacity });
  const sides = jet ? [-ENGINE_PX, ENGINE_PX] : [0];
  return plume(run.map((m) => ({ ...m, color: tintOf(m.color) })), kmPerPx, [
    { half: (u) => scale * ((jet ? 4.8 : 2) + 4 * u), opacity: 0.3, fill: FOAM },
    ...sides.map((o) => strand(o, 1, 0.45)),
    ...sides.map((o) => strand(o, 0.55, 0.6)),
  ]);
}

/** Bands one in the other in place of a blur: their edges add up to a soft one. */
const SOFT = [1, 0.78, 0.56, 0.34];
/** More steps than smoke: ships are few and drawn large, where a step would show as an edge. */
const FOAM_STEPS = 24;
/** Foam along a ship's path, from the hull's width at the stern to wider with age. `wide` is the drawn hull's width, px. It
 * fades out towards its last place as well as with age: a ship heard only now would have a slab with a cut end. */
export function foam(run: Run, kmPerPx: number, wide: number): Shape[] {
  const far = lengths(run);
  const all = far[far.length - 1] || 1;
  return plume(run.map((m, i) => ({ ...m, age: Math.min(1, Math.max(m.age, far[i] / all)) })), kmPerPx, SOFT.map((k) => ({ half: (u) => wide * (0.4 + 0.5 * u) * k, opacity: 0.09 })), FOAM_STEPS);
}

/** How far along the path each mark is. */
function lengths(run: { x: number; y: number }[]): number[] {
  const out = [0];
  for (let i = 1; i < run.length; i++) out.push(out[i - 1] + Math.hypot(run[i].x - run[i - 1].x, run[i].y - run[i - 1].y));
  return out;
}

/** The water a moving ship has just stirred, one long from the stern (0 0) to where it is gone: the shapes are filled with
 * gradients round the stern, the same two for every ship. */
export interface Stir {
  /** the pale water between the two waves */
  fan: string;
  /** the waves at its sides, bright at the outer edge: one shape in the other, the widest first */
  waves: string[];
  /** the white water behind the screws, the same way */
  wash: string[];
  /** flecks of foam; none on a ship drawn small */
  flecks: string;
}

const WAVE_SLOPE = 0.24;
const SAMPLES = 20;
/** Under this hull width on screen flecks are dust, px. */
const FLECKS_FROM_PX = 12;
/** The same scatter for every ship: how far aft, how far to the side (-1 to 1) and how large (0 to 1). */
const FLECKS = (() => {
  let seed = 7;
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: 150 }, () => {
    const u = next() ** 1.6;
    // most of it at the edges of the white water, as behind a real ship
    const side = next() < 0.55 ? (next() < 0.5 ? -1 : 1) * (0.7 + 0.35 * next()) : (2 * next() - 1) * 0.8;
    return { u: u * 0.85, side, r: next() };
  });
})();

/** `path` from the stern back, `long` how much of it the wake covers, `wide` the hull's width, all in one unit; `widePx` that width on screen. */
export function stir(path: { x: number; y: number }[], long: number, wide: number, widePx: number): Stir | null {
  const far = lengths(path);
  if (path.length < 2 || !(long > 0) || !(far[far.length - 1] > 0)) return null;
  const end = far[far.length - 1];
  const at = (s: number): [number, number] => {
    const d = Math.min(end, Math.max(0, s));
    let i = 1;
    while (i < far.length - 1 && far[i] < d) i++;
    const t = far[i] > far[i - 1] ? (d - far[i - 1]) / (far[i] - far[i - 1]) : 0;
    return [path[i - 1].x + (path[i].x - path[i - 1].x) * t, path[i - 1].y + (path[i].y - path[i - 1].y) * t];
  };
  const [x0, y0] = at(0);
  // the way over a good stretch: places wander by metres, and the waves stand far out to the side
  const spots = Array.from({ length: SAMPLES + 1 }, (_, i) => {
    const s = (i / SAMPLES) * long;
    const [a, b] = [at(s - long * 0.18), at(s + long * 0.18)];
    return { p: at(s), way: unit(b[0] - a[0], b[1] - a[1]) };
  });
  const f = (v: number) => (v / long).toFixed(4);
  const spot = (u: number, side: number) => {
    const k = Math.min(SAMPLES - 1, Math.floor(u * SAMPLES));
    const t = u * SAMPLES - k;
    const [a, b] = [spots[k], spots[k + 1]];
    const mix = (v: number, w: number) => v + (w - v) * t;
    return [mix(a.p[0], b.p[0]) - mix(a.way[1], b.way[1]) * side - x0, mix(a.p[1], b.p[1]) + mix(a.way[0], b.way[0]) * side - y0];
  };
  const band = (from: (u: number) => number, to: (u: number) => number) => {
    const [l, r] = [[] as string[], [] as string[]];
    for (let i = 0; i <= SAMPLES; i++) {
      const u = i / SAMPLES;
      l.push(spot(u, from(u)).map(f).join(' '));
      r.push(spot(u, to(u)).map(f).join(' '));
    }
    return `M${l.join('L')}L${r.reverse().join('L')}Z`;
  };
  // a wave leaves the hull steeply and bends to run aft
  const edge = (u: number) => wide * 0.42 + u ** 0.78 * long * WAVE_SLOPE;
  // a wave is thin at the stern, thickest in its first half and runs out to a point
  const thick = (u: number) => Math.min(wide * 0.26, long * 0.04) * Math.sin(Math.PI * Math.min(1, 0.12 + u * 0.88));
  const wash = SOFT.map((k) => band((u) => wide * (0.42 + 0.14 * u) * k, (u) => -wide * (0.42 + 0.14 * u) * k));
  const waves = [3, 1.7, 0.8].map((k) => [-1, 1].map((q) => band((u) => q * edge(u), (u) => q * Math.max(0, edge(u) - k * thick(u)))).join(''));
  const flecks =
    widePx < FLECKS_FROM_PX
      ? ''
      : FLECKS.map(({ u, side, r }) => {
          const [x, y] = spot(u, side * wide * (0.34 + 0.4 * u));
          const k = Number(f(wide * (0.025 + 0.055 * r) * (1 - 0.4 * u)));
          return `M${(x / long - k).toFixed(4)} ${f(y)}a${k} ${k} 0 1 0 ${2 * k} 0a${k} ${k} 0 1 0 ${-2 * k} 0z`;
        }).join('');
  return { fan: band((u) => edge(u), (u) => -edge(u)), waves, wash, flecks };
}

/** White water thrown off the bow and along the hull, in the units of `DECK`: bow up, 28 wide, 100 long. */
export const BOW_CURLS = [-1, 1]
  .map((s) => `M${s * 1} -53C${s * 13} -45 ${s * 20} -32 ${s * 23} -14C${s * 26} 2 ${s * 32} 14 ${s * 40} 24C${s * 27} 17 ${s * 19} 4 ${s * 13} -12L${s * 10} -34Z`)
  .join('');
