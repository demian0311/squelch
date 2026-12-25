<script lang="ts">
  // The ground of every local map, inside its svg: land with a shoreline (Natural Earth 10 m), hills shaded over it.
  // The land is there at once and with no network; the hills follow (`lib/ground.ts`). Issue "Maps: hills on some maps
  // only, square coasts and islands that do not exist" (#118).
  import { untrack } from 'svelte';
  import { coastPath } from '../lib/coast';
  import { hillsFor, hillsNow, loadHills } from '../lib/ground';
  import { kmBetween } from '../lib/repeaters';
  import { toKm, type Box, type Frame, type Palette, type Site } from '../lib/terrain';
  import { type Land, loadLand, world } from '../lib/world';

  interface Props {
    /** the place at 0, 0 km */
    lat: number;
    lon: number;
    /** land is drawn this far out, km */
    reach: number;
    /** what the map shows */
    box: Box;
    /** shades the hills; without it, none */
    palette?: Palette;
    /** the coastline is too coarse for this view: faint and dashed */
    rough?: boolean;
    /** hills are on the map, for its credit */
    hills?: boolean;
  }
  let { lat, lon, reach, box, palette, rough = false, hills = $bindable(false) }: Props = $props();

  /** land is drawn again only once the zero point has moved this far from where it was projected */
  const DRIFT_KM = 25;
  /** a drag or a wheel passes many views: hills are fetched for the one it stops at */
  const SETTLE_MS = 150;
  /** tiles that did not come are asked for again */
  const RETRY_MS = 60_000;

  let land = $state.raw<Land | null>(world.land);
  $effect(() => {
    if (!land) loadLand().then((l) => (land = l));
  });
  let anchor = $state.raw<Site | null>(null);
  $effect.pre(() => {
    const c = { lat, lon };
    if (!anchor || kmBetween(anchor, c) > DRIFT_KM) anchor = c;
  });
  let landPath = $derived(land && anchor ? coastPath(land, anchor, reach + 2 * DRIFT_KM) : '');
  let landAt = $derived(anchor ? toKm({ lat, lon }, anchor.lon, anchor.lat) : [0, 0]);

  let want = $derived(hillsFor(box));
  // the box is new on every status; its picture seldom is
  let place = $derived(`${want.level.zoom} ${want.frame.site.lat} ${want.frame.site.lon}`);
  let shown = $state.raw<{ url: string; frame: Frame } | null>(null);
  let shadow = $derived(palette?.shadow);
  let light = $derived(palette?.light);
  let tries = $state(0);
  $effect(() => {
    place;
    tries;
    const l = land;
    if (!l || !shadow || !light) return;
    const p = { shadow, light };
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

{#if landPath}<path d={landPath} transform="translate({landAt[0]} {landAt[1]})" class="land" class:rough />{/if}
{#if visible && at}<image href={visible.url} x={at.x} y={at.y} width={at.w} height={at.h} preserveAspectRatio="none" />{/if}
{#if landPath}<path d={landPath} transform="translate({landAt[0]} {landAt[1]})" class="shore" class:rough />{/if}

<style>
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
