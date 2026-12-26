<script lang="ts">
  // The Ships map's credit, in its corner: a button that opens where the map comes from and the cruise ports to download.
  // It says "Save ports" until they are saved, then only the credit. Owner, 2026-12-25, option 1 of issue "Ships map: port
  // maps for offline use are hard to find" (#116).
  import { ports } from '../lib/ports.svelte';
  import HarbourPorts from './HarbourPorts.svelte';
  import Icon from './Icon.svelte';

  interface Props {
    credit: string;
    /** the button's width, px, for what stands beside it */
    width?: number;
  }
  let { credit, width = $bindable(0) }: Props = $props();
  let open = $state(false);
  let el = $state<HTMLElement>();
  let unsaved = $derived(ports.ready && !ports.list.length);
</script>

<svelte:window
  onpointerdown={(e) => { if (open && !el?.contains(e.target as Node)) open = false; }}
  onkeydowncapture={(e) => {
    if (!open || e.key !== 'Escape') return;
    e.stopPropagation();
    open = false;
  }}
/>

<div class="credit" bind:this={el}>
  <button class="open" bind:offsetWidth={width} aria-expanded={open} title="Where this map comes from, and port maps for when there is no network" onclick={() => (open = !open)}>
    {#if unsaved}<b><Icon name="download" size={11} />Save ports</b>{/if}<span>{credit}</span>
  </button>
  {#if open}
    <div class="panel" role="group" aria-label="Map sources">
      <div class="from">Zoomed out<small>Natural Earth and Wikidata, inside the app</small></div>
      <div class="from">Hills<small>USGS and others, fetched as you look, then kept</small></div>
      <div class="from">Close in<small>OpenStreetMap, fetched as you look, then kept</small></div>
      <HarbourPorts />
    </div>
  {/if}
</div>

<style>
  .credit {
    position: absolute;
    right: var(--map-gap);
    top: var(--map-gap);
    left: var(--map-gap);
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 6px;
    pointer-events: none;
    z-index: 2;
  }
  .open {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 3px 10px;
    border: 0;
    border-radius: var(--r-map);
    background: color-mix(in srgb, var(--well) 60%, transparent);
    font-size: 10px;
    color: var(--fg);
    pointer-events: auto;
  }
  .open:hover,
  .open[aria-expanded='true'] {
    background: var(--raise);
  }
  .open b {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: 11px;
    font-weight: 700;
    white-space: nowrap;
    color: var(--fg-bright);
  }
  .panel {
    width: min(360px, 100%);
    padding: 4px 14px;
    border-radius: var(--r);
    background: var(--panel);
    box-shadow: var(--shade);
    font-size: 14px;
    pointer-events: auto;
  }
  .from {
    padding: 8px 0;
    border-bottom: 1px solid var(--raise);
    font-weight: 600;
  }
  small {
    display: block;
    font-size: 12px;
    font-weight: 500;
    line-height: 1.35;
    color: var(--fg-dim);
  }
</style>
