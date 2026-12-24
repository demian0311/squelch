<script lang="ts">
  // Settings: a list to download for offline use, with its size, Update and Remove.
  interface Props {
    title: string;
    say: string;
    /** a longer note, on hover */
    tip?: string;
    saved: boolean;
    /** what the download weighs */
    size: string;
    onGet: () => Promise<void>;
    onRemove: () => Promise<void>;
  }
  let { title, say, tip, saved, size, onGet, onRemove }: Props = $props();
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

<p class="say">
  <b>{title}</b>
  <small title={tip}>{say}</small>
</p>
<div class="do">
  <button disabled={busy} onclick={get}>{busy ? 'Working…' : saved ? 'Update' : `Download, ${size}`}</button>
  {#if saved && !busy}<button onclick={remove}>Remove</button>{/if}
</div>
{#if error}<p class="err">{error}</p>{/if}

<style>
  .say {
    margin: 0;
  }
  .say b {
    display: block;
    font-weight: 500;
  }
  small {
    display: block;
    margin-top: 3px;
    font-size: 12px;
    color: var(--fg-dim);
  }
  .do {
    display: flex;
    gap: 8px;
    margin-top: 10px;
  }
  button {
    padding: 5px 12px;
    border: 1px solid var(--muted);
    border-radius: var(--r-sm);
    background: var(--bg-light);
    color: var(--fg);
    font-size: 13px;
    cursor: pointer;
  }
  button:disabled {
    cursor: default;
    color: var(--fg-dim);
  }
  .err {
    margin: 8px 0 0;
    font-size: 12.5px;
    color: var(--red);
  }
</style>
