// Stations too far for the map, kept as arrows on its edge: each points toward where they stand, those in about the
// same direction folded into one ("Chicago · 8"). Distance along an arrow is not to scale; the tooltip and the list say
// how far. Built for AM's night stations (issue "AM radio: a Map view, with the far stations heard at night" (#69),
// mockup https://claude.ai/artifact/NTErgW2ytNCmPepL1WJzxo, option 1).

export interface RimPoint {
  id: string;
  hz: number;
  call: string;
  city: string;
  /** km east and south of the listener, like the map's points */
  x: number;
  y: number;
  km: number;
  /** which one a click tunes: the strongest in its direction */
  power: number;
}

export interface RimMark {
  id: string;
  points: RimPoint[];
  /** the arrow's tip on screen, px from the map's top left, and the way it points, radians (0 = east, down positive) */
  x: number;
  y: number;
  angle: number;
  text: string;
  /** the word's pill, px from the map's top left */
  box: { x: number; y: number; w: number; h: number };
}

/** Directions closer than this, radians, fold into one arrow. */
export const RIM_FOLD_RAD = 0.2;
/** How far in from the edge an arrow's tip sits, px. */
export const RIM_PAD_PX = 10;
/** The pill's height and its width per character and for its padding, px. */
export const RIM_WORD_H_PX = 17;
export const RIM_CHAR_PX = 6.2;
export const RIM_WORD_PAD_PX = 14;
/** The gap from an arrow to its pill, px. */
const RIM_GAP_PX = 12;

/** What an arrow says: one station's call and city, else the city most of them are in and how many. */
export function rimWord(points: RimPoint[]): string {
  if (points.length === 1) return `${points[0].call} ${points[0].city}`;
  const by = new Map<string, number>();
  for (const p of points) by.set(p.city, (by.get(p.city) ?? 0) + 1);
  const city = [...by].sort((a, b) => b[1] - a[1])[0][0];
  return `${city} · ${points.length}`;
}

/**
 * The arrows for points seen from the view's centre, on a map `w` × `h` px. Strongest first, so a
 * direction is named for its strongest station's group; pills that would cover each other, or anything in `keep`
 * (the map's own corner controls, px boxes), step along the edge.
 */
export function rimMarks(points: RimPoint[], view: { x: number; y: number }, w: number, h: number, keep: RimMark['box'][] = []): RimMark[] {
  if (w <= 2 * RIM_PAD_PX || h <= 2 * RIM_PAD_PX) return [];
  const groups: { angle: number; points: RimPoint[] }[] = [];
  for (const p of [...points].sort((a, b) => b.power - a.power)) {
    const angle = Math.atan2(p.y - view.y, p.x - view.x);
    const g = groups.find((g) => Math.abs(Math.atan2(Math.sin(g.angle - angle), Math.cos(g.angle - angle))) < RIM_FOLD_RAD);
    if (g) g.points.push(p);
    else groups.push({ angle, points: [p] });
  }
  const taken: RimMark['box'][] = [...keep];
  const hits = (b: RimMark['box']) => taken.some((t) => b.x < t.x + t.w + 3 && b.x + b.w > t.x - 3 && b.y < t.y + t.h + 3 && b.y + b.h > t.y - 3);
  const out: RimMark[] = [];
  for (const g of groups) {
    const dx = Math.cos(g.angle);
    const dy = Math.sin(g.angle);
    const t = Math.min(Math.abs(dx) > 1e-9 ? (w / 2 - RIM_PAD_PX) / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-9 ? (h / 2 - RIM_PAD_PX) / Math.abs(dy) : Infinity);
    const x = w / 2 + dx * t;
    const y = h / 2 + dy * t;
    const text = rimWord(g.points);
    const bw = text.length * RIM_CHAR_PX + RIM_WORD_PAD_PX;
    const bh = RIM_WORD_H_PX;
    const side = Math.abs(x - (w - RIM_PAD_PX)) < 1 ? 'r' : Math.abs(x - RIM_PAD_PX) < 1 ? 'l' : Math.abs(y - RIM_PAD_PX) < 1 ? 't' : 'b';
    const bx = side === 'r' ? x - RIM_GAP_PX - bw : side === 'l' ? x + RIM_GAP_PX : x - bw / 2;
    const by = side === 't' ? y + RIM_GAP_PX - 2 : side === 'b' ? y - RIM_GAP_PX + 2 - bh : y - bh / 2;
    const fit = (b: { x: number; y: number }) => ({ x: Math.min(Math.max(b.x, 4), w - bw - 4), y: Math.min(Math.max(b.y, 4), h - bh - 4), w: bw, h: bh });
    let box = fit({ x: bx, y: by });
    // step along the edge, then a row further in, until the pill is clear of the others
    search: for (let row = 0; row < 4; row++)
      for (let n = 0; n < 12; n++)
        for (const sg of [1, -1]) {
          const c =
            side === 'r' || side === 'l'
              ? fit({ x: bx + (side === 'r' ? -1 : 1) * row * (bw + 6), y: by + sg * n * (bh + 3) })
              : fit({ x: bx + sg * n * 30, y: by + (side === 'b' ? -1 : 1) * row * (bh + 4) });
          if (!hits(c)) {
            box = c;
            break search;
          }
        }
    taken.push(box);
    out.push({ id: g.points[0].id, points: g.points, x, y, angle: g.angle, text, box });
  }
  return out;
}
