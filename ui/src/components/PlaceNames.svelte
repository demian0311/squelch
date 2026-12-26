<svelte:options namespace="svg" />

<script lang="ts">
  // Names of seas, nations and islands on a map in km (`lib/places.ts`), and the equator, the tropics and the other named
  // lines (`lib/namedlines.ts`). They take the room that `taken` leaves, the lines' names first, and no coast or line goes
  // through a name.
  import { DETAIL_HALF_KM } from '../lib/harbour';
  import { LINE_NAME_PX, namedLines } from '../lib/namedlines';
  import type { MapView } from '../lib/mapview';
  import { crossings, LINE, NAME_PX, namesIn, placeNames, SPACED, type Places, type Taken } from '../lib/places';
  import { turned } from '../lib/ships';
  import { fromKm, toKm } from '../lib/terrain';
  import type { Shore } from '../lib/shore.svelte';
  import { loadPlaces, world } from '../lib/world';

  interface Props {
    /** where the map's km are measured from */
    lat: number;
    lon: number;
    view: MapView;
    kmPerPx: number;
    /** the direction at the top, degrees */
    up?: number;
    taken: Taken[];
    /** the coast under the map */
    shore: Shore;
  }
  let { lat, lon, view, kmPerPx, up = 0, taken, shore }: Props = $props();

  let places = $state.raw<Places | null>(world.places);
  $effect(() => {
    if (!places) loadPlaces().then((p) => (places = p));
  });
  let names = $derived.by(() => {
    if (!places || !shore.land || !shore.tall) return [];
    const v = shore.shown;
    // close in the water is drawn from finer data, which the seas' outlines do not match
    return namesIn(places, shore.land, v, (2 * v.halfKm) / shore.tall, v.halfKm > DETAIL_HALF_KM);
  });
  function spot(lon2: number, lat2: number) {
    const [x, y] = toKm({ lat, lon }, lon2, lat2);
    return turned({ x, y }, up);
  }
  let lines = $derived.by(() => {
    const flat = turned(view, -up);
    return namedLines(fromKm({ lat, lon }, flat.x, flat.y)[0], spot, taken, shore.edges, kmPerPx, shore.crossed);
  });
  let onLine = $derived(crossings(lines.flatMap((l) => l.edges), shore.edges, kmPerPx));
  let written = $derived(placeNames(names, spot, [...taken, ...lines.flatMap((l) => (l.label ? [l.label.box] : []))], shore.edges, kmPerPx, (b) => onLine(b) || shore.crossed(b)));
</script>

{#each lines as l (l.name)}
  <path d={l.d} class="line" stroke-dashoffset={l.dash} />
  {#if l.label}<text transform="translate({l.label.x} {l.label.y}) rotate({l.label.deg})" font-size={LINE_NAME_PX * kmPerPx} class="place named">{l.name}</text>{/if}
{/each}
{#each written as n}
  <text x={n.x} y={n.y} font-size={NAME_PX[n.kind] * kmPerPx} letter-spacing={NAME_PX[n.kind] * SPACED[n.kind] * kmPerPx} class="place {n.kind}">{#each n.lines as line, i (i)}<tspan x={n.x} dy={i ? NAME_PX[n.kind] * LINE * kmPerPx : 0}>{line}</tspan>{/each}</text>
{/each}

<style>
  .place {
    text-anchor: middle;
    pointer-events: none;
    font-weight: 600;
    fill: var(--fg);
    paint-order: stroke;
    stroke: var(--well);
    stroke-width: 3;
    stroke-linejoin: round;
  }
  /* a line does not inherit this, and without it the outline is 3 km wide */
  .place,
  .place tspan {
    vector-effect: non-scaling-stroke;
  }
  .line {
    fill: none;
    stroke: var(--map-sea);
    stroke-width: 1;
    /* one round is `DASH_PX` in `lib/namedlines.ts` */
    stroke-dasharray: 2 6;
    stroke-linecap: round;
    stroke-opacity: 0.45;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  .place.named {
    fill: var(--map-sea);
    fill-opacity: 0.75;
    /* not seen on water, and on land it lifts the name off the green */
    stroke: var(--map-water);
  }
  .place.nation {
    font-weight: 800;
    fill: var(--fg-bright);
  }
  .place.sea {
    font-style: italic;
    fill: var(--map-sea);
    stroke: none;
  }
</style>
