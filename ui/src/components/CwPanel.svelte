<script lang="ts">
  // What the CW reader made of the tuned signal, newest at the bottom; the text wraps and the panel keeps the end in view.
  import type { Cw } from '../lib/api';

  let { cw }: { cw: Cw | null } = $props();
</script>

<div class="cw">
  {#if cw?.text}
    <p class="text mono">{cw.text}</p>
  {:else}
    <p class="empty">Nothing read yet. Tune onto a CW signal: its tone and speed are found by themselves, and machine-sent Morse reads best.</p>
  {/if}
</div>

<style>
  .cw {
    display: flex;
    flex-direction: column-reverse;
    overflow-y: auto;
    min-height: 0;
    height: 100%;
  }
  .text {
    margin: 0;
    font-size: 15px;
    line-height: 1.6;
    letter-spacing: 0.04em;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .empty {
    color: var(--fg-dim);
    font-size: 13px;
  }
</style>
