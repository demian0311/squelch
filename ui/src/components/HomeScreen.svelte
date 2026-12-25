<script lang="ts" module>
  /** One thing to hear. `rows` are clicks of their own under the head. */
  export interface HomeCard {
    id: string;
    icon: string;
    /** Text in place of the icon, as in the band list. */
    short?: string;
    hue: string;
    name: string;
    when: string;
    big?: string;
    sub?: string;
    tip: string;
    /** Being checked right now. */
    lit?: boolean;
    faint?: boolean;
    go: () => void;
    rows?: { left: string; name: string; right: string; go: () => void }[];
  }
</script>

<script lang="ts">
  // "Near you": what is on now, what is coming up, what was heard here. The column says where a fact comes from.
  // Issue "Home screen: what is on the air near you, one click each" (#119), mockup https://claude.ai/artifact/LhsyjAHeJxZzgXVMHL6iDL, option 1.
  import Icon from './Icon.svelte';

  interface Props {
    now: HomeCard[];
    next: HomeCard[];
    heard: HomeCard[];
    /** No usable location: FM, passes and repeaters wait for one. */
    needsPlace: boolean;
    onPlace: (text: string) => void;
    /** The look round under way: the stop it is on, out of how many. */
    look: { at: number; of: number } | null;
    /** Why a look round can't start now, or null. */
    cant: string | null;
    lookMin: number;
    onLook: () => void;
  }
  let { now, next, heard, needsPlace, onPlace, look, cant, lookMin, onLook }: Props = $props();
  let place = $state('');
</script>

{#snippet card(c: HomeCard)}
  <div class="card" class:faint={c.faint} class:lit={c.lit} style:--c={c.hue}>
    <button class="main" onclick={c.go} title={c.tip}>
      <span class="hd">
        <span class="icon" class:txt={c.short}>{#if c.short}{c.short}{:else}<Icon name={c.icon} size={17} />{/if}</span>
        <span class="name">{c.name}</span>
        <span class="when fig">{c.when}</span>
      </span>
      {#if c.big}<span class="big">{c.big}</span>{/if}
      {#if c.sub}<span class="sub">{c.sub}</span>{/if}
    </button>
    {#each c.rows ?? [] as r (r.left)}
      <button class="row fig" onclick={r.go}><b>{r.left}</b><span>{r.name}</span><small>{r.right}</small></button>
    {/each}
  </div>
{/snippet}

<section class="screen" aria-label="Near you">
  <div class="cols">
    <div class="col">
      <h2 class="sect">On now</h2>
      {#if needsPlace}
        <form class="card place" onsubmit={(e) => { e.preventDefault(); if (place.trim()) onPlace(place); }}>
          <label class="big" for="home-place">Where are you?</label>
          <input id="home-place" bind:value={place} placeholder="ZIP code, state, or lat, lon" autocomplete="off" spellcheck="false" />
          <span class="sub">For stations, repeaters and the space station</span>
        </form>
      {/if}
      {#each now as c (c.id)}{@render card(c)}{/each}
    </div>
    <div class="col">
      <h2 class="sect">Coming up</h2>
      {#each next as c (c.id)}{@render card(c)}{:else}<p class="none">Nothing known in the next day</p>{/each}
    </div>
    <div class="col">
      <div class="top">
        <h2 class="sect">Heard here</h2>
        <button class="look fig" disabled={!look && !!cant} onclick={onLook} title={look ? 'Stop, and go back to what was tuned' : (cant ?? 'Checks each of these in turn with the sound off, then goes back to what was tuned')}>
          <Icon name={look ? 'stop' : 'search'} size={13} />{look ? `Stop · ${look.at} of ${look.of}` : `Look around · ${lookMin} min`}
        </button>
      </div>
      {#each heard as c (c.id)}{@render card(c)}{:else}<p class="none">Nothing here suits this antenna</p>{/each}
    </div>
  </div>
</section>

<style>
  .screen {
    position: absolute;
    inset: 0;
    z-index: 20;
    container-type: inline-size;
    padding: 0 4px 16px;
    background: var(--ground);
    box-shadow: 0 0 0 9px var(--ground);
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .cols {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 14px;
  }
  @container (max-width: 720px) {
    .cols {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .col {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
  }
  .sect {
    display: flex;
    align-items: center;
    min-height: 28px;
    padding-left: 4px;
    font-size: 14px;
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .look {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 28px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--r);
    background: var(--raise);
    color: var(--fg);
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
  }
  .look:hover:enabled {
    background: var(--sel);
  }
  .look:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .card {
    padding: 6px;
    border-radius: var(--r-lg);
    background: var(--panel);
    box-shadow: var(--shade);
  }
  .card.lit {
    box-shadow: inset 0 0 0 2px var(--c);
  }
  .card.faint .big {
    font-size: 16px;
    color: var(--fg-dim);
  }
  .main {
    display: block;
    width: 100%;
    padding: 8px 10px;
    border: 0;
    border-radius: var(--r);
    background: none;
    text-align: left;
  }
  .main:hover,
  .row:hover {
    background: var(--raise);
  }
  .hd {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .icon {
    display: grid;
    place-items: center;
    flex: none;
    width: 32px;
    height: 32px;
    border-radius: var(--r);
    color: var(--on);
    background: var(--c);
  }
  .icon.txt {
    font-size: 11px;
    font-weight: 800;
    letter-spacing: -0.3px;
  }
  .name {
    flex: 1;
    min-width: 0;
    font-weight: 700;
  }
  .when,
  .sub,
  .row small {
    font-size: 12.5px;
    color: var(--fg-dim);
  }
  .big {
    display: block;
    margin: 8px 0 1px;
    font-size: 24px;
    font-weight: 800;
    line-height: 1.15;
    color: var(--fg-bright);
  }
  .sub {
    display: block;
  }
  .row {
    display: flex;
    align-items: baseline;
    gap: 10px;
    width: 100%;
    padding: 5px 10px;
    border: 0;
    border-radius: var(--r-sm);
    background: none;
    text-align: left;
  }
  .row b {
    width: 42px;
    text-align: right;
    font-weight: 800;
    color: var(--fg-bright);
  }
  .row span {
    flex: 1;
    min-width: 0;
  }
  .place {
    padding: 8px 16px 14px;
  }
  .place input {
    width: 100%;
    height: 38px;
    margin: 6px 0;
    padding: 0 12px;
    border: 1px solid var(--muted);
    border-radius: var(--r);
    background: var(--raise);
  }
  .none {
    margin: 0;
    padding: 14px 16px;
    border: 1px dashed var(--muted);
    border-radius: var(--r-lg);
    color: var(--fg-dim);
  }
</style>
