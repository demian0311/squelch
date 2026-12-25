// The world's coast, lakes and its names, loaded on first use and then kept: the Ships and Airplanes maps share them.
import { geoArea } from 'd3-geo';
import { feature } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import { ringsOf } from './coast';
import type { Places } from './places';

export type Land = ReturnType<typeof ringsOf>;
export const world: { land: Land | null; places: Places | null } = { land: null, places: null };

/** Natural Earth 10 m, the finest there is. The lakes are rings too: filled even-odd, they are holes in the land. */
export async function loadLand(): Promise<Land> {
  if (!world.land) {
    const [land, lakes] = await Promise.all([import('world-atlas/land-10m.json'), import('./lakes.json')]);
    const topo = land.default as unknown as Topology<{ land: GeometryCollection }>;
    world.land = [...ringsOf(feature(topo, topo.objects.land)), ...(lakes.default as unknown as Land)];
  }
  return world.land;
}
export async function loadPlaces(): Promise<Places> {
  return (world.places ??= (await import('./places.json')).default as unknown as Places);
}

/** The lakes at least `deg` degrees one way and a third of it the other, for the maps of the whole world. One path, filled even-odd, holds their islands. */
export async function loadLakes(deg: number): Promise<{ type: 'MultiPolygon'; coordinates: Land[] }> {
  const wide = (r: Land[number], k: 0 | 1) => Math.max(...r.map((p) => p[k])) - Math.min(...r.map((p) => p[k]));
  const rings = ((await import('./lakes.json')).default as unknown as Land).filter((r) => Math.max(wide(r, 0), wide(r, 1)) >= deg && Math.min(wide(r, 0), wide(r, 1)) >= deg / 3);
  // d3 reads a ring that runs the wrong way as the whole earth but the lake
  return { type: 'MultiPolygon', coordinates: rings.map((r) => [geoArea({ type: 'Polygon', coordinates: [r] }) > 2 * Math.PI ? [...r].reverse() : r]) };
}
