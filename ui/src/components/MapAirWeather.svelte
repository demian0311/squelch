<svelte:options namespace="svg" />

<script lang="ts">
  // Wind and low cloud at airports, inside a map's svg (#126). It fetches the reports; the map says which it draws and where
  // the words fit (`lib/airweather.ts`), since planes, ships and their names have the room first.
  import { untrack } from 'svelte';
  import type { AirportWeather } from '../lib/api';
  import { ARROW_FROM_PX, ARROW_TO_PX, labelOf, loadReports, reportsNow, weatherTitle, type weatherLabels, type WeatherMark, type WindUnit } from '../lib/airweather';
  import { hillsFor } from '../lib/ground';
  import type { Box } from '../lib/terrain';
  import { weather } from '../lib/weather.svelte';
  import { follow } from '../lib/weatherfeed';

  interface Props {
    /** what the map shows */
    box: Box;
    /** the map is too close for weather (`tooClose`) */
    close: boolean;
    reports?: AirportWeather[];
    marks: WeatherMark[];
    labels: ReturnType<typeof weatherLabels>;
    unit: WindUnit;
    kmPerPx: number;
    /** what `labels` took for a letter, px */
    charPx: number;
    /** the direction at the top, degrees */
    up?: number;
  }
  let { box, close, reports = $bindable([]), marks, labels, unit, kmPerPx, charPx, up = 0 }: Props = $props();

  const LABEL_PX = 10;
  const HEAD_PX = 5;
  const ARROW = `M0 ${-ARROW_FROM_PX}V${-ARROW_TO_PX}M${-HEAD_PX} ${HEAD_PX - ARROW_TO_PX}L0 ${-ARROW_TO_PX}L${HEAD_PX} ${HEAD_PX - ARROW_TO_PX}`;
  let frame = $derived(hillsFor(box).frame);
  let place = $derived(`${frame.site.lat} ${frame.site.lon} ${frame.halfHKm}`);
  $effect(() => {
    place;
    if (!weather.on || close) {
      reports = [];
      return;
    }
    const f = untrack(() => frame);
    return follow({
      kept: () => reportsNow(f),
      load: () => loadReports(f),
      show: (r) => {
        weather.airports = 'came';
        reports = r.list;
      },
      lost: () => {
        weather.airports = 'failed';
        reports = [];
      },
    });
  });
</script>

{#each marks as m (m.w.icao)}
  {@const l = labelOf(labels, m, kmPerPx, charPx)}
  <g class="weather">
    <title>{weatherTitle(m.w, unit)}</title>
    <g transform="translate({m.x} {m.y}) scale({kmPerPx})">
      <circle r="2.5" class="spot" />
      {#if m.w.wind_deg !== null}
        <g transform="rotate({m.w.wind_deg + 180 - up})">
          <path d={ARROW} class="casing" />
          <path d={ARROW} class="arrow" />
        </g>
      {/if}
    </g>
    {#if l}<text x={l.x} y={l.y} text-anchor={l.anchor} font-size={LABEL_PX * kmPerPx}>{m.text}</text>{/if}
  </g>
{/each}

<style>
  .spot {
    fill: var(--map-rain);
  }
  .arrow,
  .casing {
    fill: none;
    stroke: var(--map-rain);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  .casing {
    stroke: var(--well);
    stroke-width: 5;
  }
  text {
    font-weight: 600;
    fill: var(--fg);
    paint-order: stroke;
    stroke: var(--well);
    stroke-width: 3;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
</style>
