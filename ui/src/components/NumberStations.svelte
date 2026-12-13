<script lang="ts">
  // The Number stations panel on Shortwave: a map of transmitter sites, what is on air, what is next with a countdown,
  // and one open card per station (what it is, probably whose, when else it is due). A row's click tunes it in its
  // mode; the pill books a recording. Design https://claude.ai/artifact/F9ekcpAtNAmiZLC2SS8A4B option 1.
  import type { Mode, NumberEvent } from '../lib/api';
  import { clock, until } from '../lib/iss';
  import { ATTRIBUTION, bookedFor, dueLine, factsOf, inReach, kindOf, noteText, numberRows, pageOf, toggleNumberBooking, tuneOf, whatLine, whoLine } from '../lib/numbers';
  import { newId, type Slot } from '../lib/schedule';
  import MapSplit from './MapSplit.svelte';
  import NumbersMap from './NumbersMap.svelte';

  interface Props {
    events: NumberEvent[];
    loaded: boolean;
    /** Unix seconds of the last answer, for the attribution line. */
    fetchedAt: number | null;
    now: number;
    site: { lat: number; lon: number } | null;
    slots: Slot[];
    /** The schedule slot recording now, if any. */
    recordingId: string | null;
    tunedHz: number;
    share: number;
    onShare: (share: number, save: boolean) => void;
    onTune: (hz: number, mode: Mode) => void;
    onSlots: (next: Slot[]) => void;
    onStopRecording: () => void;
    onLink: (url: string) => void;
  }
  let { events, loaded, fetchedAt, now, site, slots, recordingId, tunedHz, share, onShare, onTune, onSlots, onStopRecording, onLink }: Props = $props();

  let list = $derived(numberRows(events, now));
  // the open card: the picked event, else the newest on air
  let pick = $state.raw<NumberEvent | null>(null);
  let open = $derived(pick && (list.onAir.includes(pick) || list.next.includes(pick)) ? pick : (list.onAir[0] ?? null));
  const sitesOf = (list: NumberEvent[]) => list.flatMap((e) => factsOf(e.station)?.sites ?? []);
  let airSites = $derived(sitesOf(list.onAir));
  let nextSites = $derived(sitesOf(list.next.filter((e) => e.start < now + 3 * 3600)));
  let pickedSites = $derived(open ? (factsOf(open.station)?.sites ?? []) : []);

  const isTuned = (e: NumberEvent) => {
    const t = tuneOf(e);
    return !!t && Math.abs(t.hz - tunedHz) < 50;
  };
  function choose(e: NumberEvent) {
    pick = e;
    const t = tuneOf(e);
    if (t && inReach(e.khz)) onTune(t.hz, t.mode);
  }
  function book(e: NumberEvent, ev: MouseEvent) {
    ev.stopPropagation();
    const had = bookedFor(slots, e);
    if (had && had.id === recordingId) onStopRecording();
    onSlots(toggleNumberBooking(slots, e, newId()));
  }
  const kHz = (e: NumberEvent) => `${e.khz} kHz`;
  /** "13 min", "1 h 08": fits the time column without wrapping. */
  const soon = (start: number) => {
    const m = Math.max(0, Math.round((start - now) / 60));
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
  };
  const short = (e: NumberEvent) => {
    const f = factsOf(e.station);
    const kind = kindOf(e);
    return [f?.name ? `“${f.name}”` : kind === 'morse' ? 'Morse' : kind === 'data' ? 'data' : '', f ? `probably ${f.country}` : ''].filter(Boolean).join(' · ');
  };
  const why = (e: NumberEvent) => (inReach(e.khz) ? `${whatLine(e)}. ${whoLine(e.station)}. Click to tune it.` : 'Too high for this radio: 14.4–24 MHz is out of the dongle’s reach.');
</script>

<MapSplit {share} {onShare} inset={10}>
  {#snippet map()}<div class="mapbox">
      <NumbersMap {site} onAir={airSites} next={nextSites} picked={pickedSites} />
    </div>{/snippet}
  {#snippet rows()}<div class="nums">
      {#if !loaded}
        <p class="empty">Asking priyom.org for the schedule…</p>
      {:else if !events.length}
        <p class="empty">No schedule yet: priyom.org did not answer and nothing is cached. The app asks again within the hour.</p>
      {:else}
        <h3 class="sect">On air</h3>
        {#if !list.onAir.length}<p class="empty">Nothing on air now{list.next[0] ? `; next ${list.next[0].station} ${until(list.next[0].start, now)}` : ''}.</p>{/if}
        {#each list.onAir as e (e.station + e.start + e.khz)}
          {@render row(e, true)}
        {/each}
        <h3 class="sect">Next</h3>
        {#each list.next as e (e.station + e.start + e.khz)}
          {@render row(e, false)}
        {/each}
      {/if}
      <p class="empty foot">
        <button class="link" onclick={() => onLink('https://priyom.org')}>{ATTRIBUTION}</button>{#if fetchedAt}, fetched {clock(fetchedAt)}{/if}. A station counts as on air for 10 minutes after its listed start.
      </p>
    </div>{/snippet}
</MapSplit>

{#snippet row(e: NumberEvent, air: boolean)}
  {@const reach = inReach(e.khz)}
  {@const booked = bookedFor(slots, e)}
  {@const recNow = !!booked && booked.id === recordingId}
  {@const isOpen = open === e}
  {@const kind = kindOf(e)}
  <div class="num" class:air class:far={!reach} class:sel={isTuned(e)} class:open={isOpen}>
    <button class="head" title={why(e)} onclick={() => choose(e)}>
      <span class="when mono">{air ? `on air ${Math.max(0, Math.floor((now - e.start) / 60))} min` : soon(e.start)}</span>
      <span class="id">{e.station}</span>
      <span class="what">{short(e)}</span>
      <span class="freq mono">{kHz(e)}</span>
      <span class="mode">{reach ? (kind === 'data' ? 'data' : e.mode || '—') : 'too high'}</span>
    </button>
    {#if reach}
      <button class="pill" class:set={!!booked} class:now={recNow} title={booked ? (recNow ? 'Recording. Click to stop and cancel.' : `Booked: records from ${clock(e.start - 60)} for 11 min. Also at the foot of Bookmarks (B). Click to cancel.`) : `Record ${e.station} on ${kHz(e)} from a minute before ${clock(e.start)}`} onclick={(ev) => book(e, ev)}><i></i>{recNow ? 'Recording' : booked ? 'Will record' : 'Record'}</button>
    {/if}
    {#if isOpen}
      <div class="card">
        <p class="big">{whatLine(e)}</p>
        <p>{whoLine(e.station)}</p>
        {#if e.note}<p>{noteText(e.note)}</p>{/if}
        <p class="dim">{dueLine(events, e.station, now)}</p>
        {#if kind === 'data'}<p class="dim">Data stations send tones the app does not decode; you hear a warble.</p>{/if}
        <button class="link" onclick={() => onLink(pageOf(e.station))}>More on priyom.org</button>
      </div>
    {/if}
  </div>
{/snippet}

<style>
  .mapbox {
    position: relative;
    overflow: hidden;
    min-height: 0;
  }
  .nums {
    container-type: inline-size;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .empty {
    margin: 0;
    font-size: 12px;
    line-height: 1.45;
    color: var(--fg-dim);
  }
  .sect {
    margin: 6px 0 2px;
  }
  .num {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: center;
    gap: 2px 8px;
    border: 1px solid transparent;
    border-radius: var(--r);
    padding: 3px 6px;
  }
  .num.air {
    border-color: color-mix(in srgb, var(--red) 45%, transparent);
  }
  .num.sel {
    background: color-mix(in srgb, var(--fg) 7%, transparent);
  }
  .num.far {
    opacity: 0.5;
  }
  .head {
    all: unset;
    cursor: pointer;
    display: grid;
    grid-template-columns: 4.2em 3.4em minmax(0, 1fr) auto auto;
    gap: 8px;
    align-items: baseline;
    font-size: 12px;
    min-width: 0;
  }
  .head:focus-visible {
    outline: 1px solid var(--fg-dim);
  }
  .when {
    color: var(--yellow);
    font-size: 11px;
  }
  .air .when {
    color: var(--red);
  }
  .id {
    font-weight: 600;
    color: var(--fg-bright);
  }
  .what {
    color: var(--fg-dim);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .freq {
    font-size: 11px;
  }
  .when,
  .freq,
  .mode {
    white-space: nowrap;
  }
  /* a narrow panel keeps time, station, frequency and mode; the open card says the rest */
  @container (max-width: 380px) {
    .what {
      display: none;
    }
    .head {
      grid-template-columns: 4.2em 3.4em 1fr auto;
    }
  }
  .mode {
    font-size: 11px;
    color: var(--fg-dim);
  }
  .card {
    grid-column: 1 / -1;
    font-size: 12px;
    padding: 4px 0 4px 4.6em;
  }
  .card p {
    margin: 0 0 3px;
  }
  .card .big {
    color: var(--fg-bright);
  }
  .dim {
    color: var(--fg-dim);
  }
  .link {
    all: unset;
    cursor: pointer;
    color: var(--accent);
    font-size: 12px;
  }
  .link:hover,
  .link:focus-visible {
    text-decoration: underline;
  }
  .foot {
    margin-top: 8px;
  }
  .foot .link {
    font-size: inherit;
  }
  .pill {
    font: inherit;
    font-size: 11px;
    line-height: 16px;
    border: 1px solid var(--border);
    border-radius: 999px;
    padding: 0 8px 0 5px;
    background: transparent;
    color: var(--fg);
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .pill i {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--fg-dim);
  }
  .pill:hover,
  .pill:focus-visible {
    border-color: var(--fg);
    outline: none;
  }
  .pill.set {
    border-color: var(--red);
  }
  .pill.set i {
    background: var(--red);
  }
  .pill.now {
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--red) 30%, transparent);
  }
</style>
