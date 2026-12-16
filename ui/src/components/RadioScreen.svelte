<script lang="ts">
  // "Choose a radio": the list on its own, when there is nothing to hear yet.
  import type { Away, RadioRow } from '../lib/away';
  import RadioList from './RadioList.svelte';

  interface Props {
    /** The radio used last, which does not answer or no longer knows this computer. */
    waitFor?: Away | null;
    device?: string | null;
  }
  let { waitFor = null, device = null }: Props = $props();
  let row = $state.raw<RadioRow | null>(null);
  let say = $derived(
    !waitFor
      ? 'No dongle is plugged into this computer.'
      : !row
        ? `Looking for ${waitFor.name}.`
        : !row.answers
          ? `${waitFor.name} does not answer. Trying again.`
          : !row.fits
            ? `${waitFor.name} runs another version of Squelch.`
            : `${waitFor.name} asks for its code again.`,
  );
  function seen(rows: RadioRow[]) {
    if (!waitFor) return;
    row = rows.find((r) => r.id === waitFor.id) ?? null;
    if (row?.answers && row.paired && row.fits) location.reload();
  }
</script>

<section class="choose" aria-label="Choose a radio">
  <div>
    <h1>Choose a radio</h1>
    <p role="status">{say}</p>
    <RadioList {device} onRows={seen} />
  </div>
</section>

<style>
  .choose {
    height: 100%;
    overflow: auto;
    display: grid;
    place-items: safe center;
    padding: 24px;
  }
  div {
    display: grid;
    gap: 14px;
    width: min(440px, 100%);
  }
  h1 {
    margin: 0;
    font-size: 22px;
    color: var(--fg-bright);
  }
  p {
    margin: 0;
    color: var(--fg-dim);
  }
</style>
