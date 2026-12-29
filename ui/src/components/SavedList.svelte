<script lang="ts">
  // Settings: a list to download for offline use, with its size, Update and Remove.
  interface Props {
    title: string;
    say: string;
    /** the longer explanation, on hover */
    tip?: string;
    saved: boolean;
    /** what the download weighs */
    size: string;
    onGet: () => Promise<void>;
    onRemove: () => Promise<void>;
    /** what a download that goes on by itself is doing; empty when none does */
    doing?: string;
  }
  let { title, say, tip, saved, size, onGet, onRemove, doing = '' }: Props = $props();
  let busy = $state(false);
  let error = $state('');

  async function run(what: () => Promise<void>, failed: string) {
    busy = true;
    error = '';
    try {
      await what();
    } catch {
      error = failed;
    }
    busy = false;
  }
  const get = () => run(onGet, 'Could not download them. Check the network and try again.');
  const remove = () => run(onRemove, 'Could not remove them.');
</script>

<div class="row" title={tip}>
  <div class="what">
    {title}
    {#if error}<small class="err" role="alert">{error}</small>{:else}<small role="status">{doing || say}</small>{/if}
  </div>
  <button disabled={busy || !!doing} onclick={get}>{busy || doing ? 'Working…' : saved ? 'Update' : `Download, ${size}`}</button>
  {#if saved && !busy && !doing}<button onclick={remove}>Remove</button>{/if}
</div>

<style>
  /* the same row as `.setrow` in App.svelte */
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 48px;
    padding: 6px 0;
  }
  .row + :global(.row) {
    border-top: 1px solid var(--raise);
  }
  .what {
    flex: 1;
    min-width: 0;
    margin-right: 8px;
    font-weight: 600;
  }
  small {
    display: block;
    font-size: 12px;
    font-weight: 500;
    line-height: 1.35;
    color: var(--fg-dim);
  }
  small.err {
    color: var(--red);
  }
  button {
    flex: none;
    min-height: 32px;
    padding: 0 12px;
    border: 1px solid var(--muted);
    border-radius: var(--r);
    background: var(--raise);
    color: var(--fg);
    font-size: 13px;
    cursor: pointer;
  }
  button:disabled {
    cursor: default;
    color: var(--fg-dim);
  }
</style>
