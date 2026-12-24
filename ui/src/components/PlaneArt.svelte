<script lang="ts">
  // One plane from the side: its kind, in its airline's colours.
  import { sideOf, SIDE_BOX, type Look } from '../lib/planeart';

  let { look }: { look: Look } = $props();
</script>

<svg viewBox={SIDE_BOX} aria-hidden="true">
  {#each sideOf(look) as p, i (i)}
    {#if p.line}<path d={p.d} fill="none" stroke={p.fill} stroke-width={p.line} />
    {:else}<path d={p.d} fill={p.fill} />{/if}
  {/each}
</svg>

<style>
  svg {
    display: block;
    width: 100%;
  }
</style>
