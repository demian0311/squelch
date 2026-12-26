<script lang="ts">
  // The corner of a map: closer, wider, and on a map that follows its data, back to following it. A map that can turn has a compass on top.
  import { BUTTON_STEP, type MapLimits } from '../lib/mapview';
  import { rain } from '../lib/rain.svelte';
  import Icon from './Icon.svelte';

  interface Props {
    halfKm: number;
    limits: MapLimits;
    onZoom: (factor: number) => void;
    /** the map can turn: the direction now at its top, in degrees, and whether it is turned */
    compass?: { up: number; on: boolean; title: string; onTurn: () => void };
    /** the map can show rain: `close` while it is too close for it */
    weather?: { close: boolean };
    /** the map can frame its data by itself: `on` while it does */
    fit?: { on: boolean; title: string; onFit: () => void };
    /** the size of it all, px, for the names on the map to keep clear of */
    width?: number;
    height?: number;
  }
  let { halfKm, limits, onZoom, compass, weather, fit, width = $bindable(0), height = $bindable(0) }: Props = $props();
</script>

<div class="zoom" bind:offsetWidth={width} bind:offsetHeight={height}>
  {#if compass}
    <button type="button" class:on={compass.on} aria-pressed={compass.on} aria-label={compass.title} title={compass.title} onclick={compass.onTurn}>
      <svg width="20" height="20" viewBox="-10 -10 20 20" aria-hidden="true">
        <g transform="rotate({-compass.up})"><path d="M0 -9L3.6 0H-3.6Z" class="north" /><path d="M0 9L3.6 0H-3.6Z" class="south" /></g>
      </svg>
    </button>
  {/if}
  {#if weather && rain.offered}
    <button type="button" class:on={rain.on && !weather.close} aria-pressed={rain.on} aria-label="Rain and snow" disabled={weather.close} title={weather.close ? 'Zoom out for rain and snow' : rain.on ? 'Hide rain and snow (NOAA radar, US only)' : 'Show rain and snow (NOAA radar, US only)'} onclick={() => rain.toggle()}><Icon name="rain" size={16} /></button>
  {/if}
  <button type="button" aria-label="Closer" title="Closer (or scroll on the map)" disabled={halfKm <= limits.nearestKm} onclick={() => onZoom(BUTTON_STEP)}>+</button>
  <button type="button" aria-label="Wider" title="Wider (or scroll on the map)" disabled={halfKm >= limits.widestKm} onclick={() => onZoom(1 / BUTTON_STEP)}>−</button>
  {#if fit}
    <button type="button" class="fit" aria-label={fit.title} title={fit.title} disabled={fit.on} onclick={fit.onFit}><Icon name="shrink" size={14} /></button>
  {/if}
</div>

<style>
  .zoom {
    position: absolute;
    right: var(--map-gap);
    bottom: var(--map-gap);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border: 1px solid var(--muted);
    border-radius: var(--r-map);
  }
  button {
    width: 28px;
    height: 28px;
    padding: 0;
    border: 0;
    background: color-mix(in srgb, var(--well) 85%, transparent);
    color: var(--fg);
    font-size: 18px;
    line-height: 1;
    cursor: pointer;
    display: grid;
    place-items: center;
  }
  button + button {
    border-top: 1px solid var(--muted);
  }
  button.on {
    background: var(--accent);
    color: var(--on);
  }
  .north {
    fill: var(--red);
  }
  .south {
    fill: var(--fg-dim);
  }
  .on .north {
    fill: var(--on);
  }
  .on .south {
    fill: var(--on);
    opacity: 0.5;
  }
  button:disabled {
    color: var(--muted);
    cursor: default;
  }
  button:focus-visible {
    outline: 2px solid var(--fg-bright);
    outline-offset: -2px;
  }
</style>
