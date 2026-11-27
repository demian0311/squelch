<script lang="ts">
  // FT8 messages, newest slot first: UTC time, audio offset, text. A row picks its sender (again lets go).
  import type { Ft8Message } from '../lib/api';
  import { ft8Time, isCq, senderOf } from '../lib/ft8';

  let { list, picked, onpick }: { list: Ft8Message[]; picked: string | null; onpick: (call: string | null) => void } = $props();
</script>

<div class="list">
  {#each list as m (m.slot_ms + ':' + Math.round(m.hz) + ':' + m.text)}
    {@const who = senderOf(m.text)}
    <button class="row mono" class:cq={isCq(m.text)} class:sel={!!who && who === picked} onclick={() => onpick(who && who !== picked ? who : null)} title="Score {m.score.toFixed(0)} · {m.dt.toFixed(1)} s after the slot">
      <span class="dim">{ft8Time(m.slot_ms)}</span><span class="dim hz">{Math.round(m.hz)}</span><span class="copy">{m.text}</span>
    </button>
  {:else}
    <p class="empty">None decoded yet. Each 15 s slot on the UTC clock is decoded when it ends.</p>
  {/each}
</div>

<style>
  .list {
    display: flex;
    flex-direction: column;
    overflow-y: auto;
    min-height: 0;
  }
  .row {
    all: unset;
    box-sizing: border-box;
    cursor: pointer;
    display: grid;
    grid-template-columns: auto 4ch 1fr;
    gap: 12px;
    padding: 2px 4px;
    font-size: 12px;
    border-radius: var(--r-sm);
  }
  .hz {
    text-align: right;
  }
  .row.cq .copy {
    color: var(--pane, var(--accent));
  }
  .row:hover {
    background: var(--bg-light);
  }
  .row.sel {
    background: color-mix(in srgb, var(--pane, var(--accent)) 22%, transparent);
  }
  .empty {
    color: var(--fg-dim);
    font-size: 13px;
    padding: 8px 4px;
  }
</style>
