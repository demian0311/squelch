<script lang="ts">
  // Every radio this window can use: this computer's own, those that answer on the network, and those used before.
  import { onMount } from 'svelte';
  import { away, findRadios, forgetRadio, pairRadio, radioAt, radioSay, useRadio, withTyped, type FoundRadios, type RadioRow } from '../lib/away';
  import { flush } from '../lib/store';
  import Icon from './Icon.svelte';

  interface Props {
    /** This computer's dongle as its running engine names it; the list looks for itself when none runs. */
    device?: string | null;
    onRows?: (rows: RadioRow[]) => void;
  }
  let { device = null, onRows }: Props = $props();

  const LOOK_MS = 4000;
  let found = $state.raw<FoundRadios | null>(null);
  let typed = $state.raw<RadioRow[]>([]);
  let rows = $derived(withTyped(found?.rows ?? [], typed));
  let here = $derived(device ?? found?.here ?? null);
  const current = away()?.id ?? null;
  /** The row whose code is being typed. */
  let asking = $state<string | null>(null);
  let code = $state('');
  let address = $state('');
  let wrong = $state<{ at: string; say: string } | null>(null);
  let busy = $state(false);
  const focus = (el: HTMLInputElement) => el.focus();

  async function look() {
    const f = await findRadios().catch(() => null);
    if (!f) return;
    found = f;
    onRows?.(f.rows);
  }
  onMount(() => {
    let over = false;
    (async () => {
      while (!over) {
        await look();
        await new Promise((r) => setTimeout(r, LOOK_MS));
      }
    })();
    return () => (over = true);
  });

  /** One thing at a time; what went wrong is said where it was asked. */
  async function doing(at: string, f: () => Promise<unknown>) {
    if (busy) return;
    busy = true;
    wrong = null;
    try {
      await f();
    } catch (e) {
      wrong = { at, say: String(e) };
    }
    busy = false;
  }

  function pick(r: RadioRow) {
    wrong = null;
    if (!r.answers || !r.fits) return;
    if (!r.paired) {
      asking = asking === r.id ? null : r.id;
      code = '';
    } else if (r.id !== current) doing(r.id, () => useRadio(r.id, flush));
  }
  function digits(r: RadioRow, e: Event) {
    code = (e.currentTarget as HTMLInputElement).value.replace(/\D/g, '').slice(0, 6);
    if (code.length < 6) return;
    const sent = code;
    doing(r.id, async () => {
      code = '';
      await pairRadio(r.addr, sent);
      await useRadio(r.id, flush);
    });
  }
  function find(e: Event) {
    e.preventDefault();
    if (!address.trim()) return;
    doing('address', async () => {
      const r = await radioAt(address);
      typed = [...typed.filter((t) => t.id !== r.id), r];
      address = '';
      if (r.answers && r.fits && !r.paired) {
        asking = r.id;
        code = '';
      }
    });
  }
  const forget = (r: RadioRow) =>
    doing(r.id, async () => {
      await forgetRadio(r.id);
      typed = typed.filter((t) => t.id !== r.id);
      await look();
    });
</script>

<ul class="radios">
  <li class:on={current === null}>
    <button class="row" onclick={() => current !== null && doing('here', () => useRadio(null, flush))} aria-pressed={current === null}>
      <Icon name="headphones" size={16} />
      <span><b>This computer</b><small>{here && here !== 'No dongle' ? here : 'Plug in a dongle and it starts by itself'}</small></span>
      {#if current === null && here && here !== 'No dongle'}<em>In use</em>{/if}
    </button>
  </li>
  {#each rows as r (r.id)}
    <li class:on={r.id === current} class:off={!r.answers || !r.fits}>
      <div class="line">
        <button class="row" onclick={() => pick(r)} aria-pressed={r.id === current} aria-expanded={!r.paired && r.answers ? asking === r.id : undefined} title={r.answers ? r.addr : `${r.addr} does not answer. The computer may be off, Squelch may not be running there, or its firewall may block the port.`}>
          <Icon name="tower" size={16} />
          <span><b>{r.name}</b><small>{radioSay(r)}</small></span>
          {#if r.id === current && r.answers && r.paired}<em>In use</em>{/if}
        </button>
        {#if r.known && r.id !== current}
          <button class="forget" onclick={() => forget(r)} aria-label="Forget {r.name}" title="Forget {r.name}; it needs its code again after this"><Icon name="close" size={13} /></button>
        {/if}
      </div>
      {#if asking === r.id && !r.paired && r.answers}
        <label class="code">
          <span>The six digits Squelch shows on {r.name}</span>
          <input class="mono" inputmode="numeric" autocomplete="one-time-code" value={code} oninput={(e) => digits(r, e)} use:focus aria-label="Pairing code for {r.name}" />
          <small>To see them again, run <code>squelch serve --status</code> there.</small>
        </label>
      {/if}
      {#if wrong?.at === r.id}<p class="err" role="alert">{wrong.say}</p>{/if}
    </li>
  {/each}
</ul>
<form onsubmit={find}>
  <input class="addr" bind:value={address} placeholder="Another address, such as anchor:7355" aria-label="Another radio's address" autocapitalize="off" autocomplete="off" spellcheck="false" />
  {#if wrong?.at === 'address' || wrong?.at === 'here'}<p class="err" role="alert">{wrong.say}</p>{/if}
</form>

<style>
  .radios {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 6px;
  }
  li {
    border: 1px solid var(--muted);
    border-radius: var(--r);
    background: var(--bg-darker);
  }
  li.on {
    border-color: var(--accent);
  }
  li.off .row {
    opacity: 0.6;
  }
  .line {
    display: flex;
    align-items: center;
  }
  .row {
    flex: 1;
    min-width: 0;
    width: 100%;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 12px;
    border: 0;
    background: none;
    color: var(--fg);
    text-align: left;
    cursor: pointer;
  }
  .row span {
    flex: 1;
    min-width: 0;
    display: grid;
    gap: 1px;
  }
  .row b {
    font-weight: 500;
    color: var(--fg-bright);
  }
  small {
    font-size: 12px;
    color: var(--fg-dim);
    overflow-wrap: anywhere;
  }
  em {
    font-style: normal;
    font-size: 12px;
    color: var(--accent);
  }
  .forget {
    padding: 8px 12px;
    border: 0;
    background: none;
    color: var(--fg-dim);
    cursor: pointer;
  }
  .forget:hover {
    color: var(--fg);
  }
  .code {
    display: grid;
    gap: 8px;
    padding: 4px 12px 12px;
    font-size: 13px;
  }
  .code input {
    width: 8em;
    padding: 4px 10px;
    border: 1px solid var(--muted);
    border-radius: var(--r-sm);
    background: var(--bg-light);
    color: var(--fg-bright);
    font-size: 22px;
    letter-spacing: 4px;
  }
  form {
    margin-top: 8px;
  }
  .addr {
    box-sizing: border-box;
    width: 100%;
    min-height: 34px;
    padding: 0 10px;
    border: 1px solid var(--muted);
    border-radius: var(--r);
    background: var(--bg-light);
    color: var(--fg);
  }
  .err {
    margin: 0;
    padding: 4px 12px 8px;
    font-size: 12.5px;
    color: var(--red);
  }
</style>
