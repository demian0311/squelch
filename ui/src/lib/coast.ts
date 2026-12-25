// The world coastline as a flat SVG path in km round a place. d3's spherical clipping read the 10 m land of world-atlas
// inside out and filled the sea (seen 2026-12-22), so the rings are cut to a square here, on the flat.
import { toKm, type Site } from './terrain';

type Ring = [number, number][];
/** A ring over the date line without the jump from 180 to -180, which is a line right round the world: it made land of
 * the sea and sea of the land at every place as far north (65° to 69° N, by Russia). One round the pole stays as it is. */
export function unwrap(ring: Ring): Ring {
  let turn = 0;
  const out = ring.map(([lon, lat], i): [number, number] => {
    const step = i ? lon - ring[i - 1][0] : 0;
    if (Math.abs(step) > 180) turn -= Math.sign(step) * 360;
    return [lon + turn, lat];
  });
  return turn ? ring : out;
}

/** The rings of a GeoJSON feature or collection, holes too: the path is filled even-odd. */
export function ringsOf(shape: { type: string; features?: { geometry: unknown }[]; geometry?: unknown }): Ring[] {
  const geometries = (shape.features?.map((f) => f.geometry) ?? [shape.geometry]) as { type: string; coordinates: Ring[] | Ring[][] }[];
  return geometries.flatMap((g) => (g.type === 'Polygon' ? [g.coordinates as Ring[]] : (g.coordinates as Ring[][])).flat().map(unwrap));
}

/** Cuts a ring to the square ±`half` (Sutherland-Hodgman). */
export function cut(ring: Ring, half: number): Ring {
  let r = ring;
  for (const axis of [0, 1] as const)
    for (const side of [1, -1]) {
      const inside = (p: [number, number]) => p[axis] * side <= half;
      const out: Ring = [];
      for (let i = 0; i < r.length; i++) {
        const a = r[(i || r.length) - 1];
        const b = r[i];
        if (inside(a) !== inside(b)) {
          const t = (half * side - a[axis]) / (b[axis] - a[axis]);
          out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
        }
        if (inside(b)) out.push(b);
      }
      r = out;
    }
  return r;
}

/** The ring without the points nearer than `least` km to the one kept before; a small island keeps its shape. */
export function thin(ring: Ring, least: number): Ring {
  if (!least) return ring;
  let last = ring[0];
  const out = ring.filter((p, i) => {
    if (i && Math.hypot(p[0] - last[0], p[1] - last[1]) < least) return false;
    last = p;
    return true;
  });
  return out.length > 3 ? out : ring;
}

/** Land within `half` km east, west, north and south of `at`, in km from it as `toKm`, in steps of no less than `least` km. */
export function coastPath(rings: Ring[], at: Site, half: number, least = 0): string {
  let d = '';
  for (const ring of rings)
    // a ring across the date line from here is a whole turn away
    for (const turn of [-360, 0, 360]) {
      const km = ring.map(([lon, lat]) => toKm(at, lon + turn, lat));
      if (km.every((p) => p[0] > half) || km.every((p) => p[0] < -half) || km.every((p) => p[1] > half) || km.every((p) => p[1] < -half)) continue;
      const c = cut(thin(km, least), half);
      if (c.length > 2) d += `M${c.map((p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join('L')}Z`;
    }
  return d;
}
