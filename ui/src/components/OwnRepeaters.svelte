<script lang="ts">
  // Settings: add a RepeaterBook KML export to the user's own repeaters, which win over Hearham's list.
  import { addRepeaters } from '../lib/api';

  let input: HTMLInputElement;
  let busy = $state(false);
  let say = $state('');
  let failed = $state(false);

  async function add(files: File[]) {
    busy = true;
    failed = false;
    let n = 0;
    for (const f of files) {
      try {
        n += await addRepeaters(f.name, await f.text());
      } catch (e) {
        failed = true;
        const why = String(e instanceof Error ? e.message : e);
        say = /no repeaters/.test(why) ? `${f.name} is not a RepeaterBook KML file` : `Could not add ${f.name}: ${why}`;
        break;
      }
    }
    if (!failed) say = `${n.toLocaleString('en-US')} ${n === 1 ? 'repeater' : 'repeaters'} added`;
    busy = false;
  }
</script>

<div class="setrow" title="Repeaters come from hearham.com by themselves. A KML file you export from repeaterbook.com adds the ones it lacks.">
  <span class="what">RepeaterBook file
    <small class:err={failed} role="status">{say || 'More repeaters, from your own KML export'}</small>
  </span>
  <input
    bind:this={input}
    type="file"
    accept=".kml"
    multiple
    hidden
    onchange={(e) => {
      const files = [...(e.currentTarget.files ?? [])];
      // so the same file can be chosen again
      e.currentTarget.value = '';
      if (files.length) add(files);
    }}
  />
  <button disabled={busy} onclick={() => input.click()}>{busy ? 'Adding…' : 'Add file'}</button>
</div>

<style>
  /* the same row as `.setrow` in App.svelte, the same button as SavedList.svelte */
  .setrow {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 48px;
    padding: 6px 0;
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
    overflow-wrap: anywhere;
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
