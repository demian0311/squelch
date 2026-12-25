// The world's coast and its names, loaded on first use and then kept: the Ships and Airplanes maps share them.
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
