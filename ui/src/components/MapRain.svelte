<script lang="ts">
  // Rain and snow from US radar, inside a map's svg (#126). `RainKey.svelte` says what it shows, `MapZoom.svelte` has the switch.
  import { untrack } from 'svelte';
  import { hillsFor } from '../lib/ground';
  import { loadRain, rainNow, type RainSay } from '../lib/rain';
  import { placeOf, type Box, type Frame } from '../lib/terrain';
  import { weather } from '../lib/weather.svelte';
  import { follow } from '../lib/weatherfeed';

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

  let frame = $derived(hillsFor(box).frame);
  // the box is new on every status; its picture seldom is
  let place = $derived(`${frame.site.lat} ${frame.site.lon} ${frame.halfHKm}`);
  let shown = $state.raw<{ url: string; frame: Frame } | null>(null);
  $effect(() => {
    place;
    const c = colour;
    const clear = () => {
      shown = null;
      say = null;
    };
    if (!weather.on || !c || close) return clear();
    const f = untrack(() => frame);
    return follow({
      kept: () => rainNow(f, c),
      load: () => loadRain(f, c),
      show: (p) => {
        // out of the radars' reach nothing was asked, so it says nothing about the network
        weather.radar = p.say.state === 'away' ? 'quiet' : 'came';
        shown = p.url ? { url: p.url, frame: f } : null;
        say = p.say;
      },
      // until the new area's picture comes, the one before stays: it lies where it belongs
      waiting: () => {
        if (untrack(() => weather.radar) !== 'failed') say = { state: 'loading' };
      },
      // no network: the map is as it was without rain, and says nothing
      lost: () => {
        clear();
        weather.radar = 'failed';
      },
    });
  });
  let at = $derived(shown && placeOf({ lat, lon }, shown.frame));
</script>

{#if shown && at}<image href={shown.url} x={at.x} y={at.y} width={at.w} height={at.h} preserveAspectRatio="none" />{/if}

<style>
  image {
    pointer-events: none;
  }
</style>
