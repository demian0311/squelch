<script lang="ts">
  // AM stations as rows beside their map: the ones whose daytime ground wave reaches you, nearest first, then the
  // clear channels that come in after dark from far away, faint by day. A row tunes; pointing at one lights its mark.
  import type { AmStation } from '../lib/api';
  import { amFar, amId } from '../lib/stations';

  let { list, tunedId, dark, hoverId = null, onHover, onTune }: { list: AmStation[]; tunedId: string | null; dark: boolean; hoverId?: string | null; onHover?: (id: string | null) => void; onTune: (hz: number) => void } = $props();
  let near = $derived(list.filter((s) => s.in_reach));
  let far = $derived(list.filter(amFar));
  const where = (s: AmStation, far: boolean) => (far ? `${s.city}, ${s.state}` : s.city);
</script>

{#snippet row(s: AmStation, isFar: boolean)}
  {@const id = amId(s)}
  <button class="row" class:on={id === tunedId} class:hl={id === hoverId} class:far={isFar} onclick={() => onTune(s.hz)} onpointerenter={() => onHover?.(id)} onpointerleave={() => onHover?.(null)} title="{s.call} {s.city}, {s.state} · {Math.round(s.hz / 1e3)} kHz · {Math.round(s.km).toLocaleString()} km{isFar ? (dark ? ' · after dark, off the sky' : ' · comes in after dark only') : ''}">
    <span class="name"><b>{s.call}</b><small>{where(s, isFar)}</small></span>
    <span class="khz">{Math.round(s.hz / 1e3)}</span>
    <span class="km">{Math.round(s.km).toLocaleString()} km</span>
  </button>
{/snippet}

<div class="list">
  <div class="sect">Near you · {near.length}</div>
  {#each near as s (amId(s))}{@render row(s, false)}{/each}
  {#if far.length}
    <div class="sect">After dark, from far away · {far.length}{dark ? '' : ' · after sunset'}</div>
    <div class:faint={!dark}>
      {#each far as s (amId(s))}{@render row(s, true)}{/each}
    </div>
  {/if}
</div>

<style>
  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .list > div:not(.sect) {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .sect {
    font-size: 12px;
    font-weight: 600;
    color: var(--fg-dim);
    margin: 6px 0 2px;
  }
  .faint {
    opacity: 0.5;
  }
  .row {
    display: grid;
    grid-template-columns: 1fr auto 5.5em;
    align-items: center;
    gap: 10px;
    padding: 6px 10px;
    border: 1px solid var(--border, var(--muted));
    border-radius: var(--r);
    background: var(--bg-dark, var(--bg));
    color: var(--fg);
    text-align: left;
    cursor: pointer;
    font: inherit;
  }
  .row:hover,
  .row.hl {
    border-color: var(--fg-dim);
  }
  .row.on {
    border-color: var(--green);
  }
  .row.far.on {
    border-color: var(--blue);
  }
  .name {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .name b {
    font-weight: 600;
  }
  .far .name b {
    color: var(--blue);
  }
  .name small {
    color: var(--fg-dim);
    font-size: 11px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .khz,
  .km {
    font-family: var(--mono, monospace);
    text-align: right;
  }
  .km {
    color: var(--fg-dim);
  }
</style>
