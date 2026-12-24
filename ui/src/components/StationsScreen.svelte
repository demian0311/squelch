<script lang="ts">
  // The FM station map: every licensed station around you, green where it should reach you, the Stations list
  // beside it and the waterfall as a strip under the list. Laid out like the Repeaters screen (`MapSplit`, the
  // panel's share). Mockup 2026-12-13: https://claude.ai/artifact/H8b3ji9Pv6irgjbkKoJsnH, option 1.
  import MapSplit from './MapSplit.svelte';
  import MiniWaterfall from './MiniWaterfall.svelte';
  import type { Snippet } from 'svelte';

  interface Props {
    /** the rows' share of the width, App's own panel share: the map is the waterfall's place */
    share: number;
    onShare: (share: number, save: boolean) => void;
    map: Snippet;
    /** the Stations list, the same one the panel shows */
    list: Snippet;
    /** the radio's waterfall, a strip under the list; a click there opens it whole */
    waterfall?: Snippet;
    onSeeRadio?: () => void;
  }
  let { share, onShare, map, list, waterfall, onSeeRadio }: Props = $props();
</script>

{#snippet rowsCell()}
  <div class="list">
    {@render list()}
    {#if waterfall && onSeeRadio}<MiniWaterfall {waterfall} onOpen={onSeeRadio} />{/if}
  </div>
{/snippet}
{#snippet mapCell()}
  <div class="map">{@render map()}</div>
{/snippet}

<div class="st">
  <MapSplit {share} {onShare} map={mapCell} rows={rowsCell} />
</div>

<style>
  .st {
    position: absolute;
    inset: 0;
    z-index: 20;
    display: flex;
    flex-direction: column;
    padding: 0 2px 6px;
    background: var(--ground);
    /* covers the shadows of the panes it lies over */
    box-shadow: 0 0 0 9px var(--ground);
    overflow: hidden;
  }
  .list {
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .map {
    position: relative;
    min-height: 0;
  }
</style>
