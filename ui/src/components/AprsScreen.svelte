<script lang="ts">
  // The APRS screen on 2 m: ham stations that send their own position, on a map with the list beside it. A row opens in
  // place to what else the station sent. Issue "Ham position map" (#142).
  import type { Snippet } from 'svelte';
  import { openLink, type AprsStation } from '../lib/api';
  import { aprsGroups, aprsPage, doing, facts, iconOf, SORT, sortOf } from '../lib/aprs';
  import { heardAgo } from '../lib/meters';
  import type { Palette, Site } from '../lib/terrain';
  import AprsMap from './AprsMap.svelte';
  import Icon from './Icon.svelte';
  import MapSplit from './MapSplit.svelte';
  import MiniWaterfall from './MiniWaterfall.svelte';

  interface Props {
    stations: AprsStation[];
    site: Site | null;
    palette: Palette;
    /** Unix seconds */
    now: number;
    share: number;
    onShare: (share: number, save: boolean) => void;
    waterfall: Snippet;
    onSeeRadio: () => void;
  }
  let { stations, site, palette, now, share, onShare, waterfall, onSeeRadio }: Props = $props();

  // ages move by tens of seconds: the list redraws when a packet comes, not every second
  const STEP_S = 10;
  let clock = $derived(Math.ceil(now / STEP_S) * STEP_S * 1000);
  let groups = $derived(aprsGroups(stations, site));
  let picked = $state<string | null>(null);
  let hoverId = $state<string | null>(null);
  let map = $state<ReturnType<typeof AprsMap>>();
  let listEl = $state<HTMLElement>();

  function toggle(name: string) {
    picked = picked === name ? null : name;
    if (picked) map?.show(picked);
  }
  function fromMap(name: string) {
    picked = picked === name ? null : name;
    if (picked) requestAnimationFrame(() => listEl?.querySelector('[aria-expanded="true"]')?.scrollIntoView({ block: 'nearest' }));
  }
</script>

{#snippet mapCell()}
  <div class="mapbox"><AprsMap bind:this={map} {stations} {site} {palette} {picked} onPick={fromMap} {hoverId} onHover={(n) => (hoverId = n)} onClear={() => (picked = null)} /></div>
{/snippet}
{#snippet rowsCell()}
  <div class="side">
    <div class="list" bind:this={listEl}>
      {#each groups as g (g.title)}
        <h3 class="sect">{g.title} · {g.rows.length}</h3>
        {#each g.rows as r (r.s.name)}
          {@const s = r.s}
          {@const open = picked === s.name}
          <div class="item" class:open class:hl={hoverId === s.name}>
            <button class="r" aria-expanded={open} onclick={() => toggle(s.name)} onpointerenter={() => (hoverId = s.name)} onpointerleave={() => (hoverId = null)}>
              <span class="kind" style:color={SORT[sortOf(s.symbol)].colour}><Icon name={iconOf(s)} size={18} /></span>
              <span class="who"><b>{s.name}</b><small>{doing(s)}</small></span>
              <span class="far fig">{r.where ?? ''}<small>{heardAgo(s.at_ms, clock - STEP_S * 1000)}</small></span>
            </button>
            {#if open}
              <dl>
                {#each facts(s) as [k, v] (k)}<dt>{k}</dt><dd>{v}</dd>{/each}
              </dl>
              <button class="link" onclick={() => openLink(aprsPage(s))}><Icon name="external" size={14} />{s.by ?? s.name} on aprs.fi</button>
            {/if}
          </div>
        {/each}
      {:else}
        <p class="none">Stations send every few minutes. The first ones show up here by themselves.</p>
      {/each}
    </div>
    <MiniWaterfall {waterfall} onOpen={onSeeRadio} />
  </div>
{/snippet}

<div class="scr"><MapSplit {share} {onShare} map={mapCell} rows={rowsCell} /></div>

<style>
  .scr {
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
  .mapbox {
    position: relative;
    min-height: 0;
  }
  .side {
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .sect {
    margin: 8px 10px 2px;
  }
  .item {
    border-radius: var(--r);
  }
  .item.open,
  .item.hl {
    background: var(--raise);
  }
  .r {
    width: 100%;
    display: grid;
    grid-template-columns: 22px minmax(0, 1fr) auto;
    align-items: center;
    gap: 10px;
    padding: 6px 10px;
    border: 0;
    border-radius: var(--r);
    background: none;
    color: var(--fg);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .who,
  .far {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .who b {
    font-weight: 600;
    color: var(--fg-bright);
  }
  .far {
    text-align: right;
  }
  small {
    font-size: 12px;
    color: var(--fg-dim);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  dl {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 2px 12px;
    margin: 0;
    padding: 2px 10px 6px 42px;
    font-size: 13px;
  }
  dt {
    color: var(--fg-dim);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .link {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin: 0 10px 8px 42px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    font-size: 13px;
    cursor: pointer;
  }
  .none {
    margin: 12px 10px;
    color: var(--fg-dim);
  }
</style>
