<script lang="ts">
  // The radio's waterfall as a strip under a screen's list (FT8, Repeaters, EMS): it shows the waterfall is there, and
  // a click anywhere on it leaves the screen for the full waterfall. The strip never tunes: a button covers it.
  // Issue "A way back to the waterfall from the FT8 screen" (#61), mockup https://claude.ai/artifact/FkVsQR1XmEUpEu5fpqhJ5F
  import type { Snippet } from 'svelte';

  interface Props {
    waterfall: Snippet;
    /** names in the strip's view, `at` 0–1 across it */
    marks?: { at: number; title: string }[];
    onOpen: () => void;
  }
  let { waterfall, marks = [], onOpen }: Props = $props();

  // names nearest the middle (what is tuned) first; one that would cover a kept one is left out
  const CHAR_PX = 7;
  const PAD_PX = 20;
  let w = $state(0);
  let shown = $derived.by(() => {
    const kept: { at: number; title: string; half: number }[] = [];
    for (const m of [...marks].sort((a, b) => Math.abs(a.at - 0.5) - Math.abs(b.at - 0.5))) {
      const half = (m.title.length * CHAR_PX + PAD_PX) / 2;
      if (kept.every((k) => Math.abs(k.at - m.at) * w >= k.half + half)) kept.push({ ...m, half });
    }
    return kept;
  });
</script>

<div class="mini" bind:clientWidth={w}>
  {@render waterfall()}
  {#each shown as m (m.title)}
    <span class="mark" style:left="{m.at * 100}%">{m.title}</span>
  {/each}
  <button type="button" class="open" onclick={onOpen} title="Open the waterfall and the whole band" aria-label="Open the waterfall">
  </button>
</div>

<style>
  /* holds the waterfall's strip spectrum, and a short picture; no frequency axis (#88) */
  .mini {
    position: relative;
    flex: none;
    height: 120px;
    overflow: hidden;
    border-radius: var(--r-sm);
    border: 1px solid var(--muted);
  }
  /* a name on the strip, like the full waterfall's cards; the button above it takes the click */
  .mark {
    position: absolute;
    top: 4px;
    transform: translateX(-50%);
    padding: 1px 6px;
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
    border-radius: var(--r-sm);
    background: color-mix(in srgb, var(--bg-darker) 82%, transparent);
    border: 1px solid var(--muted);
    pointer-events: none;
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
</style>
