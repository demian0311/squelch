<script lang="ts">
  // FT8 as a screen over `main`, like the Repeaters and Airplanes screens: the map big on the left, the messages on
  // the right. The top bar's corner chip goes to the waterfall and back.
  import type { Ft8Message } from '../lib/api';
  import { MAP_KEEP_MS, type Ft8Station } from '../lib/ft8';
  import Ft8List from './Ft8List.svelte';
  import Ft8Map from './Ft8Map.svelte';
  import MapSplit from './MapSplit.svelte';

  interface Props {
    list: Ft8Message[];
    stations: Ft8Station[];
    site: { lat: number; lon: number };
    newest: number;
    picked: string | null;
    onpick: (call: string | null) => void;
    /** the colour CQs wear: the band's */
    hue: string;
    share: number;
    onShare: (v: number, save: boolean) => void;
  }
  let { list, stations, site, newest, picked, onpick, hue, share, onShare }: Props = $props();
</script>

{#snippet mapCell()}
  <div class="map">
    <Ft8Map {stations} {site} {newest} {picked} {onpick} />
    <span class="label">{stations.length} station{stations.length === 1 ? '' : 's'} that gave a square in the last {MAP_KEEP_MS / 60_000} minutes</span>
  </div>
{/snippet}
{#snippet rowsCell()}
  <Ft8List {list} {picked} {onpick} />
{/snippet}

<div class="ft8" style:--pane={hue}>
  <MapSplit {share} {onShare} map={mapCell} rows={rowsCell} />
</div>

<style>
  .ft8 {
    position: absolute;
    inset: 0;
    z-index: 20;
    display: flex;
    flex-direction: column;
    padding: 14px 18px;
    background: var(--bg);
    overflow: hidden;
  }
  .map {
    position: relative;
    min-height: 0;
  }
  .label {
    position: absolute;
    left: 8px;
    bottom: 6px;
    padding: 2px 8px;
    border-radius: var(--r-sm);
    font-size: 12px;
    color: var(--fg-dim);
    background: color-mix(in srgb, var(--bg-darker) 80%, transparent);
  }
</style>
