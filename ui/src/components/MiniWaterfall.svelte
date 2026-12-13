<script lang="ts">
  // The radio's waterfall as a strip under a screen's list (FT8, Repeaters, EMS): it shows the waterfall is there, and
  // a click anywhere on it leaves the screen for the full waterfall. The strip never tunes: a button covers it.
  // Issue "A way back to the waterfall from the FT8 screen" (#61), mockup https://claude.ai/artifact/FkVsQR1XmEUpEu5fpqhJ5F
  import type { Snippet } from 'svelte';

  interface Props {
    waterfall: Snippet;
    onOpen: () => void;
  }
  let { waterfall, onOpen }: Props = $props();
</script>

<div class="mini">
  {@render waterfall()}
  <button type="button" class="open" onclick={onOpen} title="Open the waterfall and the whole band" aria-label="Open the waterfall">
    <span>Waterfall · click to open</span>
  </button>
</div>

<style>
  /* holds the waterfall's strip spectrum, a short picture and its 22 px axis */
  .mini {
    position: relative;
    flex: none;
    height: 120px;
    overflow: hidden;
    border-radius: var(--r-sm);
    border: 1px solid var(--muted);
  }
  .open {
    all: unset;
    position: absolute;
    inset: 0;
    cursor: pointer;
    display: flex;
    align-items: flex-start;
    padding: 6px;
    box-sizing: border-box;
    border-radius: inherit;
  }
  .open:hover,
  .open:focus-visible {
    outline: 2px solid var(--pane, var(--accent));
    outline-offset: -2px;
  }
  .open span {
    padding: 2px 8px;
    border-radius: var(--r-sm);
    font-size: 12px;
    color: var(--fg);
    background: color-mix(in srgb, var(--bg-darker) 82%, transparent);
  }
</style>
