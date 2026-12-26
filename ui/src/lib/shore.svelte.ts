// The coast under a map in km, for the names on it to keep clear of. A map makes one and hands it to `PlaceNames.svelte`, so
// the coast is found once for the ships' names and the places' names.
import type { MapView } from './mapview';
import { coastIn, crossings, viewStep, type Crossed, type Edge, type Shown, type Taken } from './places';
import { turned } from './ships';
import { fromKm, toKm } from './terrain';
import { loadLand, world, type Land } from './world';

export interface ShoreView {
  /** where the map's km are measured from */
  lat: number;
  lon: number;
  view: MapView;
  halfW: number;
  kmPerPx: number;
  /** the direction at the top, degrees */
  up: number;
}

export class Shore {
  #at: () => ShoreView;
  land = $state.raw<Land | null>(world.land);
  /** the map's height, px */
  tall = $derived.by(() => {
    const { view, kmPerPx } = this.#at();
    return Math.round((2 * view.halfKm) / kmPerPx) || 0;
  });
  // a string, so that nothing that reads it runs again until the view has moved a step
  #step = $derived.by(() => {
    const { lat, lon, view, halfW, up } = this.#at();
    const flat = turned(view, -up);
    const [vLon, vLat] = fromKm({ lat, lon }, flat.x, flat.y);
    return JSON.stringify(viewStep({ lat: vLat, lon: vLon, halfKm: view.halfKm, aspect: halfW / view.halfKm, up }));
  });
  /** the view moved to its nearest step */
  shown = $derived<Shown>(JSON.parse(this.#step));
  #coast = $derived(this.land && this.tall ? coastIn(this.land, this.shown, (2 * this.shown.halfKm) / this.tall) : []);
  /** left, top, right and bottom of the view, km */
  edges = $derived.by<Taken>(() => {
    const { view, halfW } = this.#at();
    return [view.x - halfW, view.y - view.halfKm, view.x + halfW, view.y + view.halfKm];
  });
  crossed = $derived.by<Crossed>(() => {
    const { lat, lon, up, kmPerPx } = this.#at();
    const spot = (lon2: number, lat2: number) => {
      const [x, y] = toKm({ lat, lon }, lon2, lat2);
      return turned({ x, y }, up);
    };
    const lines = this.#coast.map(([lon0, lat0, lon1, lat1]): Edge => {
      const [a, b] = [spot(lon0, lat0), spot(lon1, lat1)];
      return [a.x, a.y, b.x, b.y];
    });
    return crossings(lines, this.edges, kmPerPx);
  });

  constructor(at: () => ShoreView) {
    this.#at = at;
    if (!this.land) loadLand().then((l) => (this.land = l));
  }
}
