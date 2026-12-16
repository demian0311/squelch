<script lang="ts">
  import { pair } from '../lib/served';

  interface Props {
    /** Null: nothing answered. */
    name: string | null;
    onPaired: () => void;
  }
  let { name, onPaired }: Props = $props();
  let code = $state('');
  let wrong = $state<string | null>(null);
  let busy = $state(false);
  const focus = (el: HTMLInputElement) => el.focus();

  async function send(e?: Event) {
    e?.preventDefault();
    if (busy || code.length < 6) return;
    busy = true;
    wrong = await pair(code).catch(() => 'The radio does not answer.');
    busy = false;
    if (wrong === null) onPaired();
    else code = '';
  }
  function typed(e: Event) {
    code = (e.currentTarget as HTMLInputElement).value.replace(/\D/g, '').slice(0, 6);
    if (code.length === 6) send();
  }
</script>

<form class="pair" onsubmit={send}>
  {#if name}
    <h1>{name}'s radio</h1>
    <label>
      Type the six digits Squelch shows on {name}
      <input inputmode="numeric" autocomplete="one-time-code" value={code} oninput={typed} disabled={busy} use:focus aria-label="Pairing code" />
    </label>
    {#if wrong}<p class="err" role="alert">{wrong}</p>{/if}
    <p class="dim">Once for this browser. To see the code again, run <code>squelch serve --status</code> there.</p>
  {:else}
    <h1>The radio does not answer</h1>
    <button type="button" onclick={() => location.reload()}>Try again</button>
  {/if}
</form>

<style>
  .pair {
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 16px;
    padding: 24px;
    text-align: center;
  }
  h1 {
    margin: 0;
    font-size: 22px;
    color: var(--fg-bright);
  }
  label {
    display: grid;
    gap: 12px;
    justify-items: center;
  }
  input {
    width: 8em;
    padding: 8px 12px;
    border: 1px solid var(--muted);
    border-radius: var(--r);
    background: var(--bg-darker);
    color: var(--fg-bright);
    font: 600 32px var(--mono);
    letter-spacing: 6px;
    text-align: center;
  }
  button {
    padding: 8px 16px;
    border: 1px solid var(--muted);
    border-radius: var(--r-sm);
    background: none;
    color: var(--fg);
    cursor: pointer;
  }
  p {
    margin: 0;
    max-width: 44ch;
  }
  .dim {
    color: var(--fg-dim);
    font-size: 13px;
  }
  .err {
    color: var(--red);
  }
</style>
