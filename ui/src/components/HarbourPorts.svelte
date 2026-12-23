<script lang="ts">
  // Settings: download the harbour maps for the Ships screen before a trip. Owner, 2026-12-22: not in the app itself,
  // because most users do not need them (issue "Ships in port are drawn on land and in one pile" (#98)).
  import { ports } from '../lib/ports.svelte';

  /** what the download weighs, compressed; `data/harbours.json` */
  const SIZE = '0.6 MB';
  let busy = $state(false);
  let error = $state('');
  ports.load();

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
  const get = () => run(() => ports.get(), 'Could not download them. Check the network and try again.');
  const remove = () => run(() => ports.remove(), 'Could not remove them.');
</script>

<p class="say">
  <b>{ports.list.length ? `${ports.list.length} ports saved` : 'Cruise ports for offline use'}</b>
  <small title={ports.list.map((p) => p.name).join(', ')}>
    {ports.list.length
      ? 'The Ships map draws these harbours with no network.'
      : 'For a trip with no network: harbours in the Caribbean, the Bahamas, Bermuda and the US. Online, the Ships map gets any harbour by itself.'}
  </small>
</p>
<div class="do">
  <button disabled={busy} onclick={get}>{busy ? 'Working…' : ports.list.length ? 'Update' : `Download, ${SIZE}`}</button>
  {#if ports.list.length && !busy}<button onclick={remove}>Remove</button>{/if}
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
