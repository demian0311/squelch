<script lang="ts">
  // One station's card over the FT8 map: who holds the call (the FCC record, US calls only), how far and which way,
  // what it said, and its pages on QRZ and the FCC's site.
  import * as unit from '../lib/units.svelte';
  import { askUntil } from '../lib/again';
  import * as api from '../lib/api';
  import { dbText, distanceBearing, ft8Time, gridCentre, qrzUrl, readMessage } from '../lib/ft8';
  import { compassLetters } from '../lib/radio';

  interface Props {
    call: string;
    square: string | null;
    site: { lat: number; lon: number };
    /** messages from or to this call, newest first */
    said: api.Ft8Message[];
    onClose: () => void;
  }
  let { call, square, site, said, onClose }: Props = $props();

  let info = $state<api.CallInfo | null | undefined>(undefined);
  /** why there is no answer yet; empty while the first is awaited */
  let failed = $state('');
  $effect(() => {
    const c = call;
    info = undefined;
    failed = '';
    return askUntil(() => api.callInfo(c), (i) => (info = i), (why) => (failed = why));
  });
  // the licence's own place is finer than the square; the square when there is no licence record
  let at = $derived(info?.lat != null && info.lon != null ? { lat: info.lat, lon: info.lon } : square ? gridCentre(square) : null);
  let away = $derived(at ? distanceBearing(site, at) : null);
  const CLASS: Record<string, string> = { EXTRA: 'Extra', ADVANCED: 'Advanced', GENERAL: 'General', TECHNICIAN: 'Technician', NOVICE: 'Novice' };
  let who = $derived(
    info === undefined ? (failed ? `Licence not looked up: ${failed}` : 'Looking up the licence…') : info?.known ? info.name : info ? 'No current US licence for this call' : 'Outside the US: no licence record here',
  );
  let sub = $derived(
    info?.known ? [info.city, info.kind === 'CLUB' ? 'club station' : CLASS[info.class] ? `${CLASS[info.class]} class` : ''].filter(Boolean).join(' · ') : '',
  );
  const MAX_SAID = 6;
</script>

<div class="card">
  <div class="head">
    <span class="call fig">{call}</span>
    <button type="button" class="close" onclick={onClose} aria-label="Close the card and show every station" title="Show every station">×</button>
  </div>
  <div class="who">
    <span>{who}</span>
    {#if sub}<span class="dim">{sub}</span>{/if}
    {#if info?.known}<span class="src">From the FCC licence record</span>{/if}
  </div>
  <div class="facts">
    <div><span class="lab">Square</span><span class="fig">{info?.grid || square || '—'}</span></div>
    <div><span class="lab">Distance</span><span class="fig">{away ? unit.far(away.km) : '—'}</span></div>
    <div><span class="lab">Direction</span><span class="fig">{away ? `${Math.round(away.deg)}° ${compassLetters(away.deg)}` : '—'}</span></div>
  </div>
  {#if said.length}
    <div class="said">
      <span class="lab">What it said</span>
      {#each said.slice(0, MAX_SAID) as m (m.slot_ms + ':' + m.hz + ':' + m.text)}
        {@const r = readMessage(m.text)}
        <span class="line"><span class="fig dim">{ft8Time(m.slot_ms)}</span> <span class="fig">{m.text}</span> <span class="dim">· {r.from === call ? r.words : `from ${r.from ?? 'someone'}`}{r.report !== null ? `, ${dbText(r.report)}` : ''}</span></span>
      {/each}
    </div>
  {/if}
  <div class="links">
    <button type="button" class="link" onclick={() => api.openLink(qrzUrl(call))} title="QRZ shows the details once you sign in to QRZ">QRZ profile ↗</button>
    {#if info?.uls_url}<button type="button" class="link" onclick={() => api.openLink(info!.uls_url)}>FCC licence ↗</button>{/if}
  </div>
</div>

<style>
  .card {
    position: absolute;
    right: var(--map-gap);
    top: var(--map-gap);
    width: 330px;
    max-height: calc(100% - 2 * var(--map-gap));
    overflow-y: auto;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px;
    border-radius: var(--r-map);
    border: 1px solid var(--muted);
    background: var(--panel);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.4);
    z-index: 2;
  }
  .head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
  }
  .call {
    font-size: 24px;
    font-weight: 500;
  }
  .close {
    all: unset;
    cursor: pointer;
    font-size: 20px;
    line-height: 1;
    padding: 0 4px;
    color: var(--fg-dim);
  }
  .close:hover {
    color: var(--fg);
  }
  .who {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 14px;
  }
  .who .dim {
    font-size: 13px;
  }
  .src,
  .lab {
    font-size: 11px;
    color: var(--fg-dim);
  }
  .facts {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }
  .facts div {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 13px;
  }
  .said {
    display: flex;
    flex-direction: column;
    gap: 3px;
    border-top: 1px solid var(--raise);
    padding-top: 8px;
    font-size: 12px;
  }
  .line {
    line-height: 1.35;
  }
  .links {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }
  .link {
    all: unset;
    cursor: pointer;
    font-size: 13px;
    padding: 5px 10px;
    border-radius: var(--r-sm);
    border: 1px solid color-mix(in srgb, var(--pane, var(--accent)) 50%, transparent);
    color: var(--pane, var(--accent));
  }
  .link:hover {
    background: color-mix(in srgb, var(--pane, var(--accent)) 15%, transparent);
  }
</style>
