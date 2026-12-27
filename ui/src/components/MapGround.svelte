<script lang="ts">
  // The ground of every local map, inside its svg: land with a shoreline and shallow water along it (Natural Earth
  // 10 m), colours by height and shaded hills over it (#93).
  // The land is there at once and with no network; the hills follow (`lib/ground.ts`). Issue "Maps: hills on some maps
  // only, square coasts and islands that do not exist" (#118).
  import { untrack, type Snippet } from 'svelte';
  import { coastFor, coloursAt, HILL_LEVELS, hillsFor, hillsNow, loadHills } from '../lib/ground';
  import { placeOf, toKm, type Box, type Frame, type Palette } from '../lib/terrain';
  import { loadSea, seaFrame, seaNow } from '../lib/seafloor';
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
    /** shade the sea by its depth, in the palette's colours */
    floor?: boolean;
    /** hills are on the map, for its credit */
    hills?: boolean;
    /** the map draws land finer than this coastline, with `picture` on it: here neither hills nor shallow water */
    finer?: boolean;
    /** the hills to draw on that finer land, not cut to this coastline; km from 0, 0 */
    picture?: { url: string; x: number; y: number; w: number; h: number } | null;
    /** drawn over the land and its hills, under the shoreline */
    children?: Snippet;
  }
  let { lat, lon, box, palette, rough = false, floor = false, hills = $bindable(false), finer = false, picture = $bindable(null), children }: Props = $props();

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

  let want = $derived(hillsFor(box, HILL_LEVELS));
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
  let shown = $state.raw<{ url: string; frame: Frame; uncut: boolean } | null>(null);
  let tries = $state(0);
  $effect(() => {
    place;
    tries;
    const l = land;
    const uncut = finer;
    if (!l || !palette) return;
    const { frame, level } = untrack(() => want);
    const p = coloursAt(palette, level);
    const now = hillsNow(frame, p, uncut);
    if (now) {
      shown = { url: now, frame, uncut };
      return;
    }
    let stale = false;
    let t = setTimeout(async () => {
      const { url, whole } = await loadHills(frame, p, level, l, uncut);
      if (stale) return;
      if (url || whole) shown = url ? { url, frame, uncut } : null;
      if (!whole) t = setTimeout(() => tries++, RETRY_MS);
    }, SETTLE_MS);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  });

  // the depths are in the app, so this needs no network and no wait for the view to stop
  let sea = $state.raw<{ url: string; frame: Frame } | null>(null);
  let seaWant = $derived(seaFrame(box));
  let seaPlace = $derived(`${seaWant.halfHKm} ${seaWant.site.lat} ${seaWant.site.lon}`);
  let seaColours = $derived(floor ? palette?.sea : undefined);
  $effect(() => {
    seaPlace;
    const colours = seaColours;
    if (!colours) return;
    const frame = untrack(() => seaWant);
    const now = seaNow(frame, colours);
    if (now) {
      sea = { url: now, frame };
      return;
    }
    let stale = false;
    loadSea(frame, colours).then((url) => {
      if (!stale) sea = url ? { url, frame } : null;
    });
    return () => {
      stale = true;
    };
  });
  let seaAt = $derived(seaColours && sea && placeOf({ lat, lon }, sea.frame));

  let visible = $derived(palette ? shown : null);
  $effect(() => {
    hills = !!visible;
  });
  let at = $derived(visible && placeOf({ lat, lon }, visible.frame));
  $effect(() => {
    picture = finer && visible && at ? { url: visible.url, ...at } : null;
  });
</script>

{#if sea && seaAt}<image href={sea.url} x={seaAt.x} y={seaAt.y} width={seaAt.w} height={seaAt.h} preserveAspectRatio="none" />{/if}
<!-- the sea floor has shallows of its own, and pale water at the shore hides the land's edge -->
{#if landPath && palette && !finer && !seaAt}
  {#each SHALLOWS as [px, opacity] (px)}
    <path d={landPath} transform={landAt} class="shallow" style:stroke-width={px * near} style:stroke-opacity={opacity} />
  {/each}
{/if}
{#if landPath}<path d={landPath} transform={landAt} class="land" class:rough />{/if}
{#if visible && at && !finer && !visible.uncut}<image href={visible.url} x={at.x} y={at.y} width={at.w} height={at.h} preserveAspectRatio="none" />{/if}
{@render children?.()}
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
