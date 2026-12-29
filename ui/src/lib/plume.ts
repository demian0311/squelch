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

const stepOf = (age: number) => Math.min(FADE_STEPS - 1, Math.floor(age * FADE_STEPS));

/** The path cut where a step of the fade begins, so a long stretch fades too. */
function cut(run: Run): Run {
  const out = [run[0]];
  for (let i = 1; i < run.length; i++) {
    const [a, b] = [run[i - 1], run[i]];
    for (let s = stepOf(a.age) + 1; s <= stepOf(b.age); s++) {
      const age = s / FADE_STEPS;
      const t = (age - a.age) / (b.age - a.age);
      if (t < 1) out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, age, color: a.color });
    }
    out.push(b);
  }
  return out;
}

/** Only the marks that shape the path, and those where its colour or its step of the fade changes: most of a flight is straight. */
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
    if (i < last && run[i].color === run[i - 1].color && stepOf(run[i].age) === stepOf(run[i - 1].age)) continue;
    keep[i] = 1;
    between(from, i);
    from = i;
  }
  return run.filter((_, i) => keep[i]);
}

/** Strength in a step of the fade, 1 at the craft. */
export const strength = (step: number) => (1 - step / FADE_STEPS) ** 1.25;

/** The shapes of a plume, those that lie lowest first. */
export function plume(run: Run, kmPerPx: number, strands: Strand[]): Shape[] {
  if (run.length < 2) return [];
  const path = spare(cut(bend(thin(run, kmPerPx), kmPerPx)), kmPerPx);
  const side = path.map((_, i) => way(path, i));
  // digits enough for a tenth of a px
  const digits = Math.max(0, Math.ceil(1 - Math.log10(kmPerPx)));
  const at = (i: number, px: number) => `${(path[i].x - side[i][1] * px * kmPerPx).toFixed(digits)} ${(path[i].y + side[i][0] * px * kmPerPx).toFixed(digits)}`;
  // one path for all that look the same, so two strands cost no more than one
  const out = new Map<string, Shape>();
  for (const s of strands) {
    for (let i = 0; i < path.length - 1; ) {
      const step = stepOf(path[i].age);
      const fill = s.fill ?? path[i].color;
      const [left, right] = [[] as string[], [] as string[]];
      const put = (k: number) => {
        const [mid, half] = [s.off?.(path[k].age) ?? 0, s.half(path[k].age)];
        left.push(at(k, mid + half));
        right.push(at(k, mid - half));
      };
      put(i);
      do put(++i);
      while (i < path.length - 1 && stepOf(path[i].age) === step && (s.fill ?? path[i].color) === fill);
      const opacity = Math.round(s.opacity * strength(step) * 1000) / 1000;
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

/** Foam along a ship's path: as wide as its screws' wash at the stern, and wider with age. `wide` is the drawn hull's width, px. */
export const foam = (run: Run, kmPerPx: number, wide: number): Shape[] =>
  plume(run, kmPerPx, [
    { half: (u) => wide * (0.32 + 0.55 * u), opacity: 0.32 },
    { half: (u) => wide * (0.2 + 0.4 * u), opacity: 0.3 },
  ]);

const n = (v: number) => String(Math.round(v * 100) / 100);
/** The bow waves: a V from the hull's shoulders back past the stern, px, bow up, the ship's middle at 0 0. Each shape is
 * shorter than the one before and they add up, so the V thins out at its ends. */
export function bowWaves(size: { long: number; wide: number }): string[] {
  const from = -size.long * 0.15;
  const far = size.long * 1.15;
  return [1, 0.75, 0.5].map((k) =>
    [-1, 1]
      .map((s) => {
        const [x0, y1] = [s * size.wide * 0.42, from + (far - from) * k];
        const x1 = x0 + s * (y1 - from) * 0.28;
        const w = Math.min(2.5, 0.6 + size.long * 0.012) * k;
        return `M${n(x0)} ${n(from)}L${n(x1 + w)} ${n(y1)}L${n(x1 - w)} ${n(y1)}Z`;
      })
      .join(''),
  );
}
