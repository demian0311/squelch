<script lang="ts">
  // What the rain on a map shows, in its top left corner, beside the credit or under it.
  import { STRENGTHS, type RainSay } from '../lib/rain';
  import { weather } from '../lib/weather.svelte';

  interface Props {
    say: RainSay | null;
    /** the map shows airport weather too */
    airports?: boolean;
    /** the turned map's direction, top centre: level with the credit, or under it on a narrow map */
    heading?: 'top' | 'under' | null;
  }
  let { say, airports = false, heading = null }: Props = $props();
  const timeOfDay = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  /** a map less wide than this has no room for it beside the credit, px */
  const BESIDE_PX = 660;
  /** half of the direction's width, the map's edge and a gap, px */
  const HEADING_PX = 70;
  let width = $state(0);
  let keyPx = $state(0);
  let isBeside = $derived(width >= BESIDE_PX && (!heading || keyPx + HEADING_PX <= width / 2));
</script>

<div class="place" bind:clientWidth={width} style:top="{isBeside ? 8 : heading === 'under' ? 59 : heading ? 36 : 32}px">
  {#if say && weather.offered(airports)}
    <div class="key" role="status" bind:offsetWidth={keyPx}>
      {#if say.state === 'rain'}
        <b>Rain and snow</b>
        {#each STRENGTHS as s (s.word)}<span class="sw"><i style:opacity={s.opacity}></i>{s.word}</span>{/each}
        <span>NOAA radar {timeOfDay(say.at)}</span>
      {:else if say.state === 'dry'}<b>No rain on US radar</b><span>NOAA {timeOfDay(say.at)}</span>
      {:else if say.state === 'away'}<b>No rain radar here</b><span>US only</span>
      {:else}<b>Rain radar…</b>{/if}
    </div>
  {/if}
</div>

<style>
  .place {
    position: absolute;
    left: var(--map-gap);
    right: var(--map-gap);
    display: flex;
    pointer-events: none;
  }
  .key {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 10px;
    padding: 3px 10px;
    border-radius: var(--r-map);
    background: color-mix(in srgb, var(--well) 80%, transparent);
    font-size: 11px;
    color: var(--fg);
  }
  b {
    color: var(--fg-bright);
  }
  .sw {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  i {
    width: 12px;
    height: 10px;
    border-radius: var(--r-sm);
    background: var(--map-rain);
  }
</style>
