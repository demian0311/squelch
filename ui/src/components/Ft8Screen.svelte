<script lang="ts">
  // FT8 as a screen over `main`, like the Repeaters and Airplanes screens: the map big on the left, the messages on
  // the right. A card or a call sign keeps one station and opens its card; a square keeps the stations in it.
  import type { Ft8Message } from '../lib/api';
  import { MAP_KEEP_MS, type Ft8Filter, type Ft8Show, type Ft8Station } from '../lib/ft8';
  import Ft8List from './Ft8List.svelte';
  import Ft8Map from './Ft8Map.svelte';
  import Ft8StationCard from './Ft8Station.svelte';
  import MapSplit from './MapSplit.svelte';
  import MiniWaterfall from './MiniWaterfall.svelte';
  import type { Snippet } from 'svelte';

  interface Props {
    /** the list after the filter */
    list: Ft8Message[];
    /** every message, for the card's "what it said" */
    all: Ft8Message[];
    stations: Ft8Station[];
    squares: Map<string, string>;
    site: { lat: number; lon: number };
    newest: number;
    filter: Ft8Filter;
    onFilter: (f: Ft8Filter) => void;
    show: Ft8Show;
    onShow: (s: Ft8Show) => void;
    /** the colour CQs wear: the band's */
    hue: string;
    share: number;
    onShare: (v: number, save: boolean) => void;
    /** the radio's waterfall, a strip under the list; a click there opens it whole */
    waterfall?: Snippet;
    /** names in the strip's view, `at` 0–1 across it */
    marks?: { at: number; title: string }[];
    onSeeRadio?: () => void;
  }
  let { list, all, stations, squares, site, newest, filter, onFilter, show, onShow, hue, share, onShare, waterfall, marks = [], onSeeRadio }: Props = $props();

  let call = $derived(filter && 'call' in filter ? filter.call : null);
  let square = $derived(filter && 'square' in filter ? filter.square : null);
  // a second click on what is kept lets it go
  const pickCall = (c: string | null) => onFilter(c && c !== call ? { call: c } : null);
  /** the station card's width (`Ft8Station.svelte`) and its gap to the map's edge */
  const CARD_PX = 338;
  let map_el = $state<ReturnType<typeof Ft8Map>>();
  /** Picked in the list, where the station may be off the map: the map moves to hold it. */
  function pickInList(c: string) {
    const kept = c === call;
    pickCall(c);
    if (!kept) map_el?.show(c, CARD_PX);
  }
  const pickSquare = (g: string) => onFilter(g !== square ? { square: g } : null);
  let said = $derived(call ? all.filter((m) => m.text.split(/\s+/).includes(call!)) : []);
  // calls under the pointer, on the map or in the list: both light them
  let hover = $state<string[] | null>(null);
  const onhover = (c: string[] | null) => (hover = c);
  let inSquare = $derived(square ? stations.filter((s) => s.grid === square).length : 0);
</script>

{#snippet mapCell()}
  <div class="map">
    <Ft8Map bind:this={map_el} {stations} {site} {newest} picked={call} pickedSquare={square} onpick={pickCall} onsquare={pickSquare} messages={all} {hover} {onhover} />
    {#if square}
      <div class="kept">
        <span>Square <b class="fig">{square}</b> · {inSquare} station{inSquare === 1 ? '' : 's'}</span>
        <button type="button" onclick={() => onFilter(null)}>Show all</button>
      </div>
    {/if}
    {#if call}
      <Ft8StationCard {call} square={squares.get(call) ?? null} {site} {said} onClose={() => onFilter(null)} />
    {/if}
    <span class="label">{stations.length} station{stations.length === 1 ? '' : 's'} that gave a square in the last {MAP_KEEP_MS / 60_000} minutes · hover a square to read it, click its card for the station, the square for everyone in it · outlined: heard in the newest slot</span>
  </div>
{/snippet}
{#snippet rowsCell()}
  <div class="rows">
    <Ft8List {list} {squares} {site} picked={call} onCall={pickInList} {show} {onShow} {hover} {onhover} />
    {#if waterfall && onSeeRadio}<MiniWaterfall {waterfall} {marks} onOpen={onSeeRadio} />{/if}
  </div>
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
    padding: 0 2px 6px;
    background: var(--ground);
    /* covers the shadows of the panes it lies over */
    box-shadow: 0 0 0 9px var(--ground);
    overflow: hidden;
  }
  .rows {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-height: 0;
  }
  .rows > :global(:first-child) {
    flex: 1;
  }
  .map {
    position: relative;
    min-height: 0;
  }
  .kept {
    position: absolute;
    left: var(--map-gap);
    top: var(--map-gap);
    display: flex;
    gap: 10px;
    align-items: center;
    padding: 5px 10px;
    border-radius: var(--r-map);
    border: 1px solid var(--pane);
    background: color-mix(in srgb, var(--panel) 92%, transparent);
    font-size: 13px;
  }
  .kept button {
    all: unset;
    cursor: pointer;
    color: var(--fg-dim);
  }
  .kept button:hover {
    color: var(--fg);
  }
  .label {
    position: absolute;
    left: var(--map-gap);
    /* clear of the zoom buttons */
    right: calc(var(--map-gap) * 2 + 30px);
    width: fit-content;
    bottom: var(--map-gap);
    padding: 2px 10px;
    border-radius: var(--r-map);
    font-size: 12px;
    color: var(--fg-dim);
    background: color-mix(in srgb, var(--well) 80%, transparent);
  }
</style>
