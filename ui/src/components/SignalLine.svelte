<script lang="ts">
  // The line above a list that names the signal the list comes from; a click opens About where it is explained.
  import type { SignalName } from '../lib/signals';

  let { signal, onAbout }: { signal: SignalName; onAbout: (s: SignalName) => void } = $props();
</script>

<button onclick={() => onAbout(signal)} title="More about {signal.name}"><b>{signal.name}</b> · {signal.say}</button>

<style>
  button {
    flex: none;
    padding: 8px 14px 9px;
    border: 0;
    border-bottom: 1px solid var(--muted);
    background: none;
    color: var(--fg-dim);
    font: inherit;
    font-size: 13px;
    line-height: 1.35;
    text-align: left;
    cursor: pointer;
  }
  button:hover {
    background: var(--bg-light);
  }
  b {
    font-weight: 600;
    color: var(--fg);
  }
</style>
