<script lang="ts">
  // FT8 messages, newest slot first, read out: who sent it to whom, what it says, where the sender is, the report.
  // A call sign keeps only that station (its card opens); the chips keep calls for anyone or reports.
  import * as unit from '../lib/units.svelte';
  import type { Ft8Message } from '../lib/api';
  import { dbText, distanceBearing, familyColour, familyOf, ft8Time, gridCentre, readMessage, type Ft8Show } from '../lib/ft8';
  import { compassLetters } from '../lib/radio';

  interface Props {
    list: Ft8Message[];
    squares: Map<string, string>;
    site: { lat: number; lon: number } | null;
    picked: string | null;
    onCall: (call: string) => void;
    show: Ft8Show;
    onShow: (s: Ft8Show) => void;
    /** calls under the pointer, here or on the map: their rows light, the rest dim */
    hover?: string[] | null;
    onhover?: (calls: string[] | null) => void;
  }
  let { list, squares, site, picked, onCall, show, onShow, hover = null, onhover }: Props = $props();
  // a row's sender, or (for one or two calls) its recipient too
  const lit = (from: string | null, to: string | null) => !!hover && ((!!from && hover.includes(from)) || (hover.length <= 2 && !!to && hover.includes(to)));

  const SHOWS: [Ft8Show, string][] = [
    ['all', 'Everything'],
    ['cq', 'Calling anyone'],
    ['report', 'Reports'],
  ];
  const where = (from: string | null) => {
    const sq = from ? squares.get(from) : undefined;
    if (!sq) return '';
    if (!site) return sq;
    const d = distanceBearing(site, gridCentre(sq));
    return `${sq} · ${unit.far(d.km)} ${compassLetters(d.deg)}`;
  };
  // a report of −15 dB or weaker is near the noise
  const WEAK_DB = -15;
</script>

<div class="wrap">
  <div class="shows" role="group" aria-label="Which messages">
    {#each SHOWS as [s, label] (s)}
      <button type="button" class="show" class:on={show === s} onclick={() => onShow(s)}>{label}</button>
    {/each}
  </div>
  <div class="list">
    {#each list as m (m.slot_ms + ':' + Math.round(m.hz) + ':' + m.text)}
      {@const r = readMessage(m.text)}
      {@const c = familyColour(familyOf(r.kind))}
      <div
        class="row"
        class:sel={!!picked && (r.from === picked || r.to === picked)}
        class:hl={lit(r.from, r.to)}
        class:lo={!!hover && !lit(r.from, r.to)}
        style:--k={c}
        title="{m.text} · tone {Math.round(m.hz)} Hz above the dial"
        role="presentation"
        onpointerenter={() => onhover?.(r.from ? [r.from, ...(r.to ? [r.to] : [])] : null)}
        onpointerleave={() => onhover?.(null)}
      >
        <span class="time fig">{ft8Time(m.slot_ms)}{#if m.mode === 'ft4'}<span class="ft4" title="FT4: the faster cousin of FT8, 7.5 s turns">FT4</span>{/if}</span>
        <span class="main">
          <span class="who fig">
            {#if r.from}<button type="button" class="call" class:me={r.from === picked} onclick={() => onCall(r.from!)} title="Show only {r.from}">{r.from}</button>{:else}<span class="dim">{r.kind === 'text' ? m.text : 'someone'}</span>{/if}
            {#if r.kind !== 'text'}
              <span class="dim">→</span>
              {#if r.to}<button type="button" class="call to" class:me={r.to === picked} onclick={() => onCall(r.to!)} title="Show only {r.to}">{r.to}</button>{:else}<span class="dim">anyone</span>{/if}
            {/if}
          </span>
          <span class="what"><span class="kind" style:color={c}>{r.words}</span>{#if where(r.from)}<span class="dim">{' · ' + where(r.from)}</span>{/if}</span>
        </span>
        <span class="rep fig" class:weak={r.report !== null && r.report <= WEAK_DB}>{r.report === null ? '' : dbText(r.report)}</span>
      </div>
    {:else}
      <p class="empty">{show === 'all' ? 'None decoded yet. Each 15 s slot on the UTC clock is decoded when it ends.' : 'None of these yet.'}</p>
    {/each}
  </div>
</div>

<style>
  .wrap {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-height: 0;
  }
  .shows {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    flex: none;
  }
  .show {
    all: unset;
    cursor: pointer;
    font-size: 12px;
    padding: 3px 10px;
    border-radius: 999px;
    border: 1px solid var(--muted);
    color: var(--fg-dim);
  }
  .show.on {
    border-color: var(--pane, var(--accent));
    color: var(--fg);
    background: color-mix(in srgb, var(--pane, var(--accent)) 18%, transparent);
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: 1px;
    overflow-y: auto;
    min-height: 0;
  }
  .row {
    display: grid;
    grid-template-columns: 6ch 1fr 7ch;
    gap: 10px;
    align-items: center;
    padding: 4px 6px 4px 8px;
    border-radius: var(--r-sm);
    border-left: 3px solid var(--k, transparent);
  }
  .row:hover,
  .row.hl {
    background: var(--raise);
  }
  .row.lo {
    opacity: 0.4;
  }
  .row.sel {
    background: color-mix(in srgb, var(--pane, var(--accent)) 16%, transparent);
  }
  .time {
    font-size: 11px;
    color: var(--fg-dim);
    display: flex;
    flex-direction: column;
  }
  .ft4 {
    font-size: 10px;
    color: var(--pane, var(--accent));
  }
  .main {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }
  .who {
    display: flex;
    gap: 6px;
    align-items: baseline;
    font-size: 13px;
    white-space: nowrap;
    overflow: hidden;
  }
  .call {
    all: unset;
    cursor: pointer;
    text-decoration: underline dotted var(--fg-dim);
    text-underline-offset: 3px;
  }
  .call:hover,
  .call.me {
    color: var(--pane, var(--accent));
  }
  .call.to {
    color: var(--fg-dim);
  }
  .what {
    font-size: 12px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .rep {
    text-align: right;
    font-size: 12px;
  }
  .rep.weak {
    color: var(--orange, var(--yellow));
  }
  .empty {
    color: var(--fg-dim);
    font-size: 13px;
    padding: 8px 4px;
  }
</style>
