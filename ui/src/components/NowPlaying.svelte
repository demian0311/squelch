<script lang="ts">
  // What the tuned FM station is playing, opened under its row in the Stations list (Radio view and Map view alike):
  // album art or logo, song, artist and album, the FM/HD switch. HD costs a fifth of a core, so it never starts by
  // itself: a station with HD sidebands shows a button to turn it on. Hidden when the station has named nothing.
  // Mockup 2026-12-17: https://claude.ai/artifact/E5DtyEd9dgvfpDj5pVjQMV, option 2.
  import Level from './Level.svelte';
  import Icon from './Icon.svelte';
  import { hdLabel, hdState, nowLines } from '../lib/hd';
  import type { Hd, HdImage, Rds } from '../lib/api';

  interface Props {
    hd: Hd | null;
    rds: Rds | null;
    /** HD sidebands seen on the tuned station */
    sidebands: boolean;
    /** the HD program chosen for this station; null plays analog */
    program: number | null;
    /** digital audio playing (held a moment over gaps) */
    audio: boolean;
    picture: HdImage | undefined;
    /** HD signal quality, 0–100 */
    quality: number;
    /** names of the HD tab's extras the station sends, such as Traffic and Radar */
    extras: string[];
    onProgram: (p: number | null) => void;
    onExtras: () => void;
  }
  let { hd, rds, sidebands, program, audio, picture, quality, extras, onProgram, onExtras }: Props = $props();

  let lines = $derived(nowLines(hd, rds));
  let offer = $derived(sidebands && program === null && !hd);
  let shown = $derived(!!(lines.song || lines.who || hd || offer || picture));
</script>

{#if shown}
  <div class="now">
    {#if picture}
      <img class="art" src={picture.data_url} alt={picture.kind === 'art' ? 'Album art' : 'Station logo'} />
    {:else if hd?.incoming != null}
      <div class="art wait" title="A picture is arriving, {Math.round(hd.incoming * 100)}% here"><Icon name="image" size={20} /><span style:width="{hd.incoming * 100}%"></span></div>
    {/if}
    <div class="tx">
      {#if lines.song}<span class="song">{lines.song}</span>{/if}
      {#if lines.who}<span class="who">{lines.who}</span>{/if}
      {#if lines.note}<span class="note">{lines.note}</span>{/if}
      {#if hd || offer || extras.length}
        <div class="foot">
          {#if hd?.synced}
            <div class="progs" title={hdState({ ...hd, digital: audio }, program !== null)}>
              <button class:sel={program === null} onclick={() => onProgram(null)} title="Analog FM">FM</button>
              {#each hd.programs.length ? hd.programs : [0] as p}
                <button class:sel={p === program} onclick={() => onProgram(p)} title="Digital program {p + 1}">{hdLabel(p)}</button>
              {/each}
            </div>
            <span title="Digital signal quality"><Level pct={quality} width="52px" height="6px" /></span>
          {:else if hd && !hd.error}
            <span class="note">Looking for the digital signal…</span>
            <button class="chip" onclick={() => onProgram(null)} title="Stop looking and play analog FM">FM</button>
          {:else if offer}
            <button class="chip on" onclick={() => onProgram(0)} title="Decode this station's digital signal: album art, song titles, more programs. Costs about a fifth of a core.">HD Radio here · Turn on</button>
          {/if}
          {#each extras as x}
            <button class="chip end" onclick={onExtras} title="Show the station's {x.toLowerCase()}">{x}</button>
          {/each}
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .now {
    display: flex;
    gap: 10px;
    padding: 8px 12px 10px 10px;
    border-left: 2px solid var(--c);
    background: color-mix(in srgb, var(--c) 14%, transparent);
  }
  .art {
    flex: none;
    width: 76px;
    height: 76px;
    border-radius: var(--r);
    object-fit: cover;
  }
  .wait {
    position: relative;
    display: grid;
    place-items: center;
    overflow: hidden;
    color: var(--fg-dim);
    background: var(--bg-light);
  }
  /* a picture on its way; fills as its pieces arrive */
  .wait span {
    position: absolute;
    left: 0;
    bottom: 0;
    height: 4px;
    background: var(--c);
    transition: width 0.4s;
  }
  .tx {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .tx > span {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .song {
    font-size: 15px;
    font-weight: 600;
    color: var(--c);
  }
  .who {
    font-size: 13px;
  }
  .note {
    font-size: 12px;
    color: var(--fg-dim);
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-top: auto;
    padding-top: 6px;
  }
  .progs {
    display: flex;
    gap: 2px;
    padding: 2px;
    border-radius: var(--r-sm);
    background: var(--bg-dark);
  }
  .progs button,
  .chip {
    padding: 2px 8px;
    border: 0;
    border-radius: var(--r-sm);
    background: none;
    color: var(--fg-dim);
    font: inherit;
    font-family: var(--mono);
    font-size: 11px;
    cursor: pointer;
  }
  .progs button.sel {
    background: var(--c);
    color: var(--bg-darker);
  }
  .chip {
    border: 1px solid var(--muted);
    font-family: inherit;
  }
  .chip.on {
    border-color: var(--c);
    color: var(--c);
  }
  .chip.end {
    margin-left: auto;
  }
  .progs button:hover,
  .chip:hover {
    color: var(--fg);
  }
</style>
