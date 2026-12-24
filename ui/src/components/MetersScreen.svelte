<script lang="ts">
  // The Meters screen: every gas, water and power meter heard, with its number and reading. A row opens in place to
  // name or hide the meter and to see its use by the hour. Mockup 2026-12-17, issue #73.
  import { tick } from 'svelte';
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';
  import MiniWaterfall from './MiniWaterfall.svelte';
  import { dayUse, FIRST_ROWS, heardAgo, KIND_ICON, KIND_NAME, NAME_MAX, orderMeters, timelinePath, TIMELINE_MS, useSay, type Hidden, type Meter, type MeterMap, type Named, type Order } from '../lib/meters';

  interface Props {
    /** the band's colour */
    hue: string;
    meters: MeterMap;
    named: Named;
    hidden: Hidden;
    /** Unix seconds */
    now: number;
    onName: (number: number, name: string) => void;
    onHide: (number: number) => void;
    onShow: (number: number) => void;
    waterfall: Snippet;
    onSeeRadio: () => void;
  }
  let { hue, meters, named, hidden, now, onName, onHide, onShow, waterfall, onSeeRadio }: Props = $props();

  // ages and timelines move by tens of seconds: the list redraws when a message comes, not every second
  const STEP_S = 10;
  let clock = $derived(Math.ceil(now / STEP_S) * STEP_S * 1000);
  let openNo = $state<number | null>(null);
  /** The name as typed: the saved one is trimmed, and would take a space away between two words. */
  let typed = $state('');
  let held = $state.raw<Order | null>(null);
  let order = $derived(orderMeters(meters, named, hidden, held));
  let all = $state(false);
  let shown = $derived(all ? order.others : order.others.slice(0, FIRST_ROWS));
  let hiddenList = $derived(Object.entries(hidden));
  let showHidden = $state(false);
  let hidButton = $state<HTMLElement>();

  const titleOf = (m: Meter) => named[m.number]?.name || KIND_NAME[m.kind];
  function toggle(n: number) {
    openNo = openNo === n ? null : n;
    typed = named[n]?.name ?? '';
    held = openNo === null ? null : orderMeters(meters, named, hidden);
  }
  async function hide(n: number) {
    onHide(n);
    openNo = null;
    held = null;
    await tick();
    hidButton?.focus();
  }
</script>

{#snippet row(n: number)}
  {@const m = meters.get(n)}
  {#if m}
    {@const open = openNo === n}
    <div class="mt" class:open>
      <button class="r" aria-expanded={open} onclick={() => toggle(n)}>
        <span class="kind"><Icon name={KIND_ICON[m.kind]} size={18} /></span>
        <b>{titleOf(m)}</b>
        <span class="num fig">{m.number}</span>
        <span class="val fig">{m.reading}</span>
        <svg class="tl" viewBox="0 0 {TIMELINE_MS / 1000} 1" preserveAspectRatio="none" role="img" aria-label="{m.msgs.length} messages in the last {TIMELINE_MS / 60_000} minutes">
          <path d={timelinePath(m.msgs, clock)} />
        </svg>
        <span class="ago">{heardAgo(m.at, clock - STEP_S * 1000)}</span>
        <span class="chev"><Icon name={open ? 'chevronDown' : 'chevronRight'} size={16} /></span>
      </button>
      {#if open}
        {@const day = dayUse(m, clock)}
        {@const most = Math.max(1, ...day.hours.map((h) => h ?? 0))}
        <div class="more">
          <div>
            <label for="meter-name">Name</label>
            <input id="meter-name" autocomplete="off" spellcheck="false" maxlength={NAME_MAX} placeholder="Our gas, next door…" bind:value={typed} oninput={() => onName(n, typed)} />
            <button class="act" onclick={() => hide(n)}><Icon name="eyeOff" size={16} />Hide this meter</button>
          </div>
          <div>
            <b>{useSay(day)}</b>
            <div class="bars" role="img" aria-label="Units used each hour today">
              {#each day.hours as u, h (h)}
                <i class:off={u === null} style:height={u == null ? null : `${Math.max(2, (u / most) * 100)}%`} title={u === undefined ? undefined : `${String(h).padStart(2, '0')}:00 · ${u === null ? 'nothing heard' : `${u} unit${u === 1 ? '' : 's'}`}`}></i>
              {/each}
            </div>
            <div class="ax"><span>midnight</span><span>6 am</span><span>noon</span><span>6 pm</span><span>midnight</span></div>
          </div>
        </div>
      {/if}
    </div>
  {/if}
{/snippet}

<div class="scr" style:--c={hue}>
  <div class="list">
    {#if order.named.length}
      <h3 class="sect">Named</h3>
      {#each order.named as n (n)}{@render row(n)}{/each}
    {/if}
    {#if order.others.length}
      <h3 class="sect">{order.named.length ? 'Others near you' : 'Near you'}, strongest first</h3>
      {#each shown as n (n)}{@render row(n)}{/each}
      {#if order.others.length > FIRST_ROWS}
        <button class="line" onclick={() => (all = !all)} aria-expanded={all}><Icon name={all ? 'chevronDown' : 'chevronRight'} size={14} />{all ? `Only the ${FIRST_ROWS} strongest` : `${order.others.length - FIRST_ROWS} more`}</button>
      {/if}
    {:else if !order.named.length && !hiddenList.length}
      <p class="none">Each meter sends its reading every minute or so. The first ones show up here by themselves.</p>
    {/if}
    {#if hiddenList.length}
      <button class="line" bind:this={hidButton} onclick={() => (showHidden = !showHidden)} aria-expanded={showHidden}><Icon name="eyeOff" size={16} />{hiddenList.length} hidden<Icon name={showHidden ? 'chevronDown' : 'chevronRight'} size={14} /></button>
      {#if showHidden}
        {#each hiddenList as [n, h] (n)}
          <div class="gone"><span>{h.name || KIND_NAME[h.kind]}</span><span class="num fig">{n}</span><button class="act" onclick={() => onShow(+n)}><Icon name="eye" size={16} />Show again</button></div>
        {/each}
      {/if}
    {/if}
  </div>
  <MiniWaterfall {waterfall} onOpen={onSeeRadio} />
</div>

<style>
  .scr {
    position: absolute;
    inset: 0;
    z-index: 20;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 0 2px 6px;
    background: var(--ground);
    /* covers the shadows of the panes it lies over */
    box-shadow: 0 0 0 9px var(--ground);
    container-type: inline-size;
  }
  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .list > * {
    flex: none;
  }
  .none {
    margin: 0;
    color: var(--fg-dim);
  }
  .sect {
    margin-top: 8px;
  }
  .mt {
    border: 1px solid var(--muted);
    border-radius: var(--r);
    background: var(--raise);
  }
  .mt.open {
    border-color: var(--c);
  }
  .r {
    display: grid;
    grid-template-columns: 22px minmax(110px, 1.2fr) 88px 80px minmax(60px, 1.4fr) 80px 18px;
    gap: 12px;
    align-items: center;
    width: 100%;
    min-height: 40px;
    padding: 6px 12px;
    border: 0;
    background: none;
    text-align: left;
  }
  .r b {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .kind {
    display: flex;
    color: var(--c);
  }
  .num {
    font-size: 13px;
    color: var(--fg-dim);
  }
  .val {
    font-weight: 600;
    color: var(--fg-bright);
    text-align: right;
  }
  .tl {
    width: 100%;
    height: 18px;
    border-bottom: 1px solid var(--muted);
  }
  .tl path {
    stroke: var(--c);
    stroke-width: 2px;
    vector-effect: non-scaling-stroke;
    fill: none;
  }
  .ago {
    color: var(--fg-dim);
    font-size: 13px;
    text-align: right;
    white-space: nowrap;
  }
  .chev {
    display: flex;
    color: var(--fg-dim);
  }
  .more {
    display: grid;
    grid-template-columns: minmax(0, 210px) minmax(0, 1fr);
    gap: 18px 30px;
    padding: 6px 14px 14px 46px;
  }
  .more label {
    display: block;
    margin-bottom: 4px;
    font-size: 13px;
    color: var(--fg-dim);
  }
  .more input {
    width: 100%;
    min-height: 36px;
    padding: 0 10px;
    border: 1px solid var(--muted);
    border-radius: var(--r);
    background: var(--well);
  }
  .act {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    min-height: 32px;
    margin-top: 12px;
    padding: 0 12px;
    border: 1px solid var(--muted);
    border-radius: var(--r);
    background: var(--ground);
  }
  .bars {
    display: grid;
    grid-template-columns: repeat(24, minmax(0, 1fr));
    gap: 3px;
    align-items: end;
    height: 80px;
    margin-top: 8px;
    border-bottom: 1px solid var(--muted);
  }
  .bars i {
    border-radius: 2px 2px 0 0;
    background: var(--c);
  }
  .bars i:not([style*='height']) {
    height: 100%;
    background: none;
  }
  .bars i.off {
    height: 100%;
    background: repeating-linear-gradient(135deg, transparent 0 4px, color-mix(in srgb, var(--fg-dim) 60%, transparent) 4px 5px);
  }
  .ax {
    display: flex;
    justify-content: space-between;
    margin-top: 4px;
    font-size: 12px;
    color: var(--fg-dim);
  }
  .line {
    display: flex;
    align-items: center;
    align-self: flex-start;
    gap: 8px;
    min-height: 34px;
    padding: 0 4px;
    border: 0;
    background: none;
    color: var(--fg-dim);
  }
  .line:hover {
    color: var(--fg);
  }
  .gone {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 4px 12px;
    border: 1px dashed var(--muted);
    border-radius: var(--r);
    color: var(--fg-dim);
  }
  .gone .act {
    margin: 0 0 0 auto;
    color: var(--fg);
  }
  @container (max-width: 600px) {
    .r {
      grid-template-columns: 22px minmax(0, 1fr) auto 18px;
      row-gap: 0;
    }
    .kind {
      grid-row: 1 / 3;
    }
    .tl {
      display: none;
    }
    .num {
      grid-column: 2;
      grid-row: 2;
    }
    .val {
      grid-column: 3;
      grid-row: 1;
    }
    .ago {
      grid-column: 3;
      grid-row: 2;
    }
    .chev {
      grid-column: 4;
      grid-row: 1 / 3;
    }
    .more {
      grid-template-columns: minmax(0, 1fr);
      padding-left: 14px;
    }
  }
</style>
