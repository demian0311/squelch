<script lang="ts">
  // In place of an empty list of repeaters: none is listed here, or the list itself has not come yet
  // (issue 'Repeaters: say "Getting the repeater list" during the first download' (#123)).
  import * as api from '../lib/api';
  import { REPEATER_HELP } from '../lib/repeaters';

  /** `none`: what to say when the list is here. `pad`: stands in a panel with no padding of its own. */
  let { none, pad = false }: { none: string; pad?: boolean } = $props();

  const LOOK_MS = 3_000;
  let list = $state<api.RepeaterList>('saved');
  $effect(() => {
    // a radio of an older version does not know: then as if saved
    const look = () => api.repeaterList().then((s) => (list = s), () => {});
    look();
    const t = setInterval(look, LOOK_MS);
    return () => clearInterval(t);
  });
</script>

<p class:pad>
  {#if list === 'getting'}Getting the repeater list…{:else}{list === 'failed' ? 'The repeater list could not be downloaded. Squelch tries again by itself.' : none} <button onclick={() => api.openLink(REPEATER_HELP)}>Add a repeater list</button>{/if}
</p>

<style>
  p {
    color: var(--fg-dim);
    margin: 6px 2px;
  }
  p.pad {
    margin: 0;
    padding: 12px;
    font-size: 12px;
    line-height: 1.45;
  }
  button {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
  }
  button:hover {
    text-decoration: underline;
  }
</style>
