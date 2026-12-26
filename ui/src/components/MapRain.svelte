<script lang="ts">
  // Rain and snow from US radar, inside a map's svg (#126). `RainKey.svelte` says what it shows, `MapZoom.svelte` has the switch.
  import { untrack } from 'svelte';
  import { hillsFor } from '../lib/ground';
  import { FRESH_MS, loadRain, rainNow, type RainPicture, type RainSay } from '../lib/rain';
  import { rain } from '../lib/rain.svelte';
  import { placeOf, type Box, type Frame } from '../lib/terrain';

  interface Props {
    /** the place at 0, 0 km */
    lat: number;
    lon: number;
    /** what the map shows */
    box: Box;
    /** without it, no rain */
    colour?: string;
    /** the map is closer than the radar can show (`tooClose`) */
    close: boolean;
    say?: RainSay | null;
  }
  let { lat, lon, box, colour, close, say = $bindable(null) }: Props = $props();

  /** a drag or a wheel passes many views: rain is fetched for the one it stops at */
  const SETTLE_MS = 400;
  const RETRY_MS = 60_000;

  let frame = $derived(hillsFor(box).frame);
  // the box is new on every status; its picture seldom is
  let place = $derived(`${frame.site.lat} ${frame.site.lon} ${frame.halfHKm}`);
  let shown = $state.raw<{ url: string; frame: Frame } | null>(null);
  $effect(() => {
    place;
    const c = colour;
    if (!rain.on || !c || close) {
      shown = null;
      say = null;
      return;
    }
    const f = untrack(() => frame);
    let gone = false;
    let t: ReturnType<typeof setTimeout>;
    const show = (p: RainPicture) => {
      shown = p.url ? { url: p.url, frame: f } : null;
      say = p.say;
    };
    const fetchIt = async () => {
      if (document.hidden) {
        t = setTimeout(fetchIt, RETRY_MS);
        return;
      }
      const p = await loadRain(f, c);
      if (gone) return;
      if (p) {
        rain.failed = false;
        show(p);
      } else if (!rainNow(f, c)) {
        // no network: the map is as it was without rain, and says nothing
        shown = null;
        say = null;
        rain.failed = true;
      }
      t = setTimeout(fetchIt, p ? FRESH_MS : RETRY_MS);
    };
    const kept = rainNow(f, c);
    // until the new area's picture comes, the one before stays: it lies where it belongs
    if (kept) show(kept);
    else if (!untrack(() => rain.failed)) say = { state: 'loading' };
    t = setTimeout(fetchIt, kept ? Math.max(SETTLE_MS, kept.got + FRESH_MS - Date.now()) : SETTLE_MS);
    return () => {
      gone = true;
      clearTimeout(t);
    };
  });
  let at = $derived(shown && placeOf({ lat, lon }, shown.frame));
</script>

{#if shown && at}<image href={shown.url} x={at.x} y={at.y} width={at.w} height={at.h} preserveAspectRatio="none" />{/if}

<style>
  image {
    pointer-events: none;
  }
</style>
