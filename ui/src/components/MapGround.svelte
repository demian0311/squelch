<script lang="ts">
  // The ground of every local map, inside its svg: land with a shoreline and shallow water along it (Natural Earth
  // 10 m), colours by height and shaded hills over it (#93).
  // The land is there at once and with no network; the hills follow (`lib/ground.ts`). Issue "Maps: hills on some maps
  // only, square coasts and islands that do not exist" (#118).
  import { untrack } from 'svelte';
  import { coastFor, hillsFor, hillsNow, loadHills } from '../lib/ground';
  import { toKm, type Box, type Frame, type Palette } from '../lib/terrain';
  import { type Land, loadLand, world } from '../lib/world';

  interface Props {
    /** the place at 0, 0 km */
    lat: number;
    lon: number;
    /** what the map shows */
    box: Box;
    /** colours the hills; without it, no hills and no shallow water */
    palette?: Palette;
    /** the coastline is too coarse for this view: faint and dashed */
    rough?: boolean;
    /** hills are on the map, for its credit */
    hills?: boolean;
  }
  let { lat, lon, box, palette, rough = false, hills = $bindable(false) }: Props = $props();

  /** a drag or a wheel passes many views: hills are fetched for the one it stops at */
  const SETTLE_MS = 150;
  /** tiles that did not come are asked for again */
  const RETRY_MS = 60_000;

  let land = $state.raw<Land | null>(world.land);
  $effect(() => {
    if (!land) loadLand().then((l) => (land = l));
  });
  /** strokes under the land, widest first, px: their outer halves are the shallow water */
  const SHALLOWS = [[24, 0.22], [11, 0.36]];
  /** they are full size up to a view this tall, km, and thinner beyond it, else small islands are blots */
  const FULL_KM = 150;
  let near = $derived(Math.min(1, Math.sqrt(FULL_KM / ((box.north - box.south) * 111))));

  let want = $derived(hillsFor(box));
  // the box is new on every status; its picture seldom is
  let place = $derived(`${want.level.zoom} ${want.frame.site.lat} ${want.frame.site.lon}`);
  let landPath = $derived.by(() => {
    place;
    return land ? coastFor(untrack(() => want).frame, land) : '';
  });
  // the path's km are true at its own middle: a degree east is as wide here as this map has it
  let landAt = $derived.by(() => {
    const { site } = want.frame;
    const [x, y] = toKm({ lat, lon }, site.lon, site.lat);
    const wide = toKm({ lat, lon }, site.lon + 1, site.lat)[0] - x;
    return `translate(${x} ${y}) scale(${wide / toKm(site, site.lon + 1, site.lat)[0]} 1)`;
  });
  let shown = $state.raw<{ url: string; frame: Frame } | null>(null);
  let tries = $state(0);
  $effect(() => {
    place;
    tries;
    const l = land;
    const p = palette;
    if (!l || !p) return;
    const { frame, level } = untrack(() => want);
    const now = hillsNow(frame, p);
    if (now) {
      shown = { url: now, frame };
      return;
    }
    let stale = false;
    let t = setTimeout(async () => {
      const { url, whole } = await loadHills(frame, p, level, l);
      if (stale) return;
      if (url || whole) shown = url ? { url, frame } : null;
      if (!whole) t = setTimeout(() => tries++, RETRY_MS);
    }, SETTLE_MS);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  });
  let visible = $derived(palette ? shown : null);
  $effect(() => {
    hills = !!visible;
  });
  let at = $derived.by(() => {
    if (!visible) return null;
    // the picture's own edges in degrees, put where this map has them
    const { site, halfWKm, halfHKm } = visible.frame;
    const east = toKm(site, site.lon + 1, site.lat)[0];
    const north = -toKm(site, site.lon, site.lat + 1)[1];
    const [x, y] = toKm({ lat, lon }, site.lon - halfWKm / east, site.lat + halfHKm / north);
    const [x2, y2] = toKm({ lat, lon }, site.lon + halfWKm / east, site.lat - halfHKm / north);
    return { x, y, w: x2 - x, h: y2 - y };
  });
</script>

{#if landPath && palette}
  {#each SHALLOWS as [px, opacity] (px)}
    <path d={landPath} transform={landAt} class="shallow" style:stroke-width={px * near} style:stroke-opacity={opacity} />
  {/each}
{/if}
{#if landPath}<path d={landPath} transform={landAt} class="land" class:rough />{/if}
{#if visible && at}<image href={visible.url} x={at.x} y={at.y} width={at.w} height={at.h} preserveAspectRatio="none" />{/if}
{#if landPath}<path d={landPath} transform={landAt} class="shore" class:rough />{/if}

<style>
  .shallow {
    fill: none;
    stroke: var(--map-shallow);
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  .land {
    fill: var(--map-land);
    fill-rule: evenodd;
    pointer-events: none;
  }
  .land.rough {
    fill-opacity: 0.35;
  }
  image {
    pointer-events: none;
  }
  .shore {
    fill: none;
    stroke: var(--map-shore);
    stroke-width: 1.2;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  .shore.rough {
    stroke-dasharray: 3 4;
  }
</style>
