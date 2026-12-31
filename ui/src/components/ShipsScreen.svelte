<script lang="ts">
  // Ships near you: AIS ships on a map beside a list, a guess at which ship you are on, and the ships heard on earlier days.
  // Mockup 2026-12-17 (layout 1), issue "Ships near you" (#81).
  import * as unit from '../lib/units.svelte';
  import { tick, type Snippet } from 'svelte';
  import { askUntil } from '../lib/again';
  import * as api from '../lib/api';
  import type { Ship, ShipDay, ShipInfo, ShipSeen } from '../lib/api';
  import { compassLetters } from '../lib/radio';
  import { shortAgo } from '../lib/repscreen';
  import { closeShips, flagOf, infoFacts, isStation, kindWord, passWords, MIN_MOVING_KN, ownShip, LAST_PLACED_MS, lastSeen, placeAge, placeAgeWord, placeDue, toPlace, refusedNow, rowGroups, shipFamily, shipLinks, shipName, shipRows, statusWord, tapeWord, withListed, type Refused, type Tape } from '../lib/ships';
  import { goingWord } from '../lib/going';
  import type { Wakes } from '../lib/wake';
  import { artOf, hullFill, SIDE, SIDE_BOX } from '../lib/shipart';
  import type { Palette, Site } from '../lib/terrain';
  import Icon from './Icon.svelte';
  import MapSplit from './MapSplit.svelte';
  import MiniWaterfall from './MiniWaterfall.svelte';
  import ShipsMap from './ShipsMap.svelte';

  interface Props {
    /** the band's colour */
    hue: string;
    ships: Ship[];
    /** where each ship has been, by MMSI */
    wakes: Wakes;
    /** ships the user said are not theirs */
    notMine: Refused[];
    onNotMine: (mmsi: number, on: boolean) => void;
    /** the ship the user said is theirs */
    mine: number | null;
    onMine: (mmsi: number) => void;
    /** the user said they are on land: no ship is guessed */
    onLand: boolean;
    onOnLand: (on: boolean) => void;
    site: Site | null;
    palette: Palette;
    /** Unix seconds */
    now: number;
    /** the rows' share of the width, App's own panel share: the map is the waterfall's place */
    share: number;
    onShare: (share: number, save: boolean) => void;
    waterfall: Snippet;
    onSeeRadio: () => void;
    /** the recording of both channels while one runs, and where the last one went */
    tape: Tape | null;
    lastTape: string | null;
    onTape: (on: boolean) => void;
    /** at least one AIS channel is being received now */
    receiving: boolean;
  }
  let { hue, ships: heard, wakes, notMine, onNotMine, mine, onMine, onLand, onOnLand, site, palette, now, share, onShare, waterfall, onSeeRadio, tape, lastTape, onTape, receiving }: Props = $props();

  const SHIP_DAYS = 14;
  const EARLIER_REFRESH_MS = 60_000;

  // ages move by tens of seconds: the screen redraws when a message comes, not every second
  const STEP_S = 10;
  let clockMs = $derived(Math.ceil(now / STEP_S) * STEP_S * 1000);

  let tab = $state<'near' | 'earlier'>('near');
  let days = $state.raw<ShipDay[]>([]);
  let pickMmsi = $state<number | null>(null);
  /** the ship pointed at, on the map or in the list: both light it */
  let hoverId = $state<number | null>(null);
  let map_el = $state<ReturnType<typeof ShipsMap>>();
  let list_el = $state<HTMLElement | undefined>();

  // names from the FCC's licences for the ships that have sent none, asked for when such a ship is new, and again
  // now and then: the list may not have come yet
  const NAMES_AGAIN_MS = 5 * 60_000;
  let listed = $state.raw<Record<string, string>>({});
  let nameless = $derived(
    [...new Set([...heard, ...days.flatMap((d) => d.ships)].filter((s) => !s.name?.trim() && !isStation(s.mmsi)).map((s) => s.mmsi))].sort().join(),
  );
  $effect(() => {
    if (!nameless) return;
    const mmsis = nameless.split(',').map(Number);
    let gone = false;
    const ask = () => api.shipNames(mmsis).then((n) => { if (!gone) listed = n; }, () => {});
    ask();
    const t = setInterval(ask, NAMES_AGAIN_MS);
    return () => {
      gone = true;
      clearInterval(t);
    };
  });

  let ships = $derived(withListed(heard.filter((s) => !isStation(s.mmsi)), listed));
  let stations = $derived(heard.filter((s) => isStation(s.mmsi)));
  let refused = $derived(refusedNow(notMine, clockMs));
  let own = $derived(onLand ? null : ownShip(ships, mine, refused, clockMs));
  let settled = $derived(own !== null && own.mmsi === mine);
  let rows = $derived(shipRows(ships, own, site, clockMs));
  // only round the ship the user marked: a guess can be the wrong ship
  let close = $derived(closeShips(rows, settled ? own : null, clockMs));
  let passes = $derived(passWords(rows, settled ? own : null, close, clockMs));
  let groups = $derived(rowGroups(rows, close));
  let picked = $derived(pickMmsi === null ? null : (ships.find((s) => s.mmsi === pickMmsi) ?? null));
  let pickedMmsi = $derived(picked?.mmsi ?? null);

  // no ship has sent a position yet: the map opens where the log last had yours
  let unplaced = $derived(onLand ? null : toPlace(ships, own));
  let logged = $state.raw<Ship | null>(null);
  $effect(() => {
    const mmsi = unplaced;
    logged = null;
    if (mmsi === null) return;
    let gone = false;
    api.shipLastPlaced(mmsi, Date.now() - LAST_PLACED_MS).then((s) => { if (!gone) logged = s; }, () => {});
    return () => {
      gone = true;
    };
  });

  // Wikidata's answer for the ship opened, asked once per opening
  let info = $state.raw<ShipInfo | null>(null);
  // Wikidata took from 0.1 to 15 s, 2026-12-22
  let looking = $state(false);
  /** why there is no answer yet */
  let failed = $state('');
  $effect(() => {
    const mmsi = pickedMmsi;
    info = null;
    // the simulator's and other made-up numbers have no country and are never looked up
    const ask = mmsi !== null && flagOf(mmsi) !== null;
    looking = ask;
    failed = '';
    if (mmsi === null || !ask) return;
    return askUntil(
      () => api.shipInfo(mmsi),
      (i) => {
        info = i;
        looking = false;
      },
      (why) => (failed = why),
    );
  });

  function pick(mmsi: number | null) {
    pickMmsi = pickMmsi === mmsi ? null : mmsi;
    // picked in the list, where the ship may be off the map: the map moves to hold it
    const shown = pickMmsi;
    if (shown !== null) tick().then(() => map_el?.show(shown));
  }
  /** "My ship": the map stays where it is, unless the ship is out of view. */
  function mark(mmsi: number) {
    onMine(mmsi);
    tick().then(() => map_el?.show(mmsi));
  }
  function hoverOnMap(mmsi: number | null) {
    hoverId = mmsi;
    // its row may be out of sight; an open card being read stays where it is
    if (mmsi !== null && pickedMmsi === null) list_el?.querySelector(`[data-mmsi="${mmsi}"]`)?.scrollIntoView({ block: 'nearest' });
  }
  function mapPick(mmsi: number) {
    pickMmsi = mmsi;
    tab = 'near';
  }
  // a pick from the map brings its row into view, and so does "My ship", which moves the row to the top
  $effect(() => {
    void mine;
    if (pickedMmsi === null || tab !== 'near') return;
    // the card's own-ship button first, so it is not left under the edge
    for (const part of ['.card .refused', '.row.picked']) list_el?.querySelector(part)?.scrollIntoView({ block: 'nearest' });
  });

  // ── earlier days ─────────────────────────────
  $effect(() => {
    if (tab !== 'earlier') return;
    const load = () => api.shipsHeard(SHIP_DAYS).then((d) => (days = d));
    load();
    const t = setInterval(load, EARLIER_REFRESH_MS);
    return () => clearInterval(t);
  });
  const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  function dayWord(day: string, nowMs: number) {
    if (day === utcDay(nowMs)) return 'Today';
    if (day === utcDay(nowMs - 86_400_000)) return 'Yesterday';
    return new Date(`${day}T12:00:00Z`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  }
  const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const seenLine = (s: ShipSeen) => [kindWord(s.ship_type), s.length_m ? unit.size(s.length_m) : null, s.destination].filter(Boolean).join(' · ');

  // ── words ─────────────────────────────
  const fix = (n: number | null, digits = 0) => (n === null ? '' : n.toFixed(digits));
  /** What it is, in a row's second line. The rest is in its card. */
  function whatWords(s: Ship): string {
    const named = !!(s.name?.trim() || s.listed);
    const kind = kindWord(s.ship_type) ?? (named || !flagOf(s.mmsi) ? null : `MMSI ${s.mmsi}`);
    return [kind, s.length_m ? unit.size(s.length_m) : null, named ? null : kind ? 'no name yet' : 'No name yet', !s.name?.trim() && s.listed ? 'FCC licence' : null].filter(Boolean).join(' · ');
  }
  /** What it does, at the right of that line: its speed, else why it has none. */
  function doingWord(s: Ship, course = false): string {
    if ((s.speed ?? 0) < MIN_MOVING_KN) return (s.status !== 0 && statusWord(s.status)) || (s.speed === null ? '' : 'Stopped');
    const dir = s.course ?? s.heading;
    return unit.speed(s.speed!) + (course && dir !== null ? ` ${compassLetters(dir)}` : '');
  }
  /** What matters more than what a ship is, and takes the second line: its place is old, it passes close, or no place yet. */
  function urgent(s: Ship): { word: string; more: string; kind: 'old' | 'pass' | 'due' } | null {
    const a = placeAge(s, clockMs);
    if (a?.old) return { word: lastSeen(s), more: a.driftKm > 0 ? unit.within(a.driftKm) : '', kind: 'old' };
    const pass = passes.get(s.mmsi);
    if (pass) return { word: pass, more: '', kind: 'pass' };
    const due = placeDue(s, clockMs);
    return due ? { word: due, more: '', kind: 'due' } : null;
  }
  /** The arrow beside a distance points the way it does on the map, which can be turned. */
  let mapUp = $derived(map_el?.upNow() ?? 0);
  /** The facts that are words; the others are numbers, in the number face. */
  const WORDS = new Set(['Kind', 'Going to', 'Status', 'Type', 'Owner', 'Run by', 'In service']);
  const degWord = (d: number | null) => (d === null ? null : `${Math.round(d)}°`);
  function size(s: Ship) {
    if (s.length_m === null) return null;
    return s.beam_m === null ? unit.size(s.length_m) : unit.size(s.length_m, s.beam_m);
  }
  const heardWord = (s: Ship) => `${shortAgo(Math.max(0, (clockMs - s.last_ms) / 1000))} ago`;
  function placeWord(s: Ship) {
    const a = placeAge(s, clockMs);
    return a && placeAgeWord(a);
  }
  function facts(s: Ship): [string, string][] {
    const f: [string, string | null][] = [
      ['Kind', (kindWord(s.ship_type) ?? 'Not sent yet') + (s.class_b ? ' · class B' : '')],
      ['Callsign', s.callsign],
      ['MMSI', String(s.mmsi)],
      ['Size', size(s)],
      ['Going to', goingWord(s, clockMs)],
      ['Draught', s.draught === null ? null : unit.depth(s.draught)],
      ['Speed', s.speed === null ? null : unit.speed(s.speed)],
      ['Course', degWord(s.course)],
      ['Heading', degWord(s.heading)],
      ['Status', statusWord(s.status)],
      ['Position', placeWord(s)],
      ['Heard', `${heardWord(s)}, on AIS`],
    ];
    return f.filter((x): x is [string, string] => !!x[1]);
  }
</script>

{#snippet glyph(s: Pick<Ship, 'ship_type' | 'length_m'>, yours = false, outline = false)}
  {@const f = shipFamily(s.ship_type)}
  <svg class="glyph" class:outline viewBox={SIDE_BOX} aria-hidden="true">
    {#each SIDE[artOf(f, s.length_m)] as p, i (i)}
      {#if p.line}<path d={p.d} fill="none" style="stroke:{outline ? 'var(--fg-dim)' : p.fill}" stroke-width={p.line} />
      {:else}<path d={p.d} style={outline ? '' : `fill:${p.fill === 'hull' ? (yours ? 'var(--yellow)' : hullFill(f)) : p.fill}`} />{/if}
    {/each}
  </svg>
{/snippet}

{#snippet second(s: Ship, yours = false)}
  {@const u = urgent(s)}
  {#if u}
    <small class="say {u.kind}" title={u.kind === 'old' ? 'When it last sent its position, and how far it can have gone since at that speed' : undefined}><span>{u.word}</span>{#if u.more}<span class="end">{u.more}</span>{/if}</small>
  {:else}
    {@const what = whatWords(s)}
    <small class="say"><span title={what}>{what}</span><span class="end">{doingWord(s, yours)}</span></small>
  {/if}
{/snippet}

{#snippet row(s: Ship, km: number | null, toward: number | null)}
  <button class="row" class:picked={s.mmsi === pickedMmsi} class:hl={s.mmsi === hoverId} data-mmsi={s.mmsi} onpointerenter={() => (hoverId = s.mmsi)} onpointerleave={() => (hoverId = null)} onclick={() => pick(s.mmsi)}>
    {@render glyph(s, false, placeAge(s, clockMs)?.unsure)}
    <b title={shipName(s)}>{shipName(s)}</b>
    {#if km !== null && toward !== null}
      <span class="r" class:close={close.has(s.mmsi)} title="{compassLetters(toward)} of {own ? 'your ship' : 'you'}">{unit.far(km)}<svg class="way" viewBox="0 0 10 10" aria-hidden="true" style="transform:rotate({toward - mapUp}deg)"><path d="M5 0L9 9.5L5 7.2L1 9.5Z" fill="currentColor" /></svg></span>
    {/if}
    {@render second(s)}
  </button>
{/snippet}

{#snippet yourShip(s: Ship)}
  <button class="row yours" class:picked={s.mmsi === pickedMmsi} class:hl={s.mmsi === hoverId} data-mmsi={s.mmsi} onpointerenter={() => (hoverId = s.mmsi)} onpointerleave={() => (hoverId = null)} onclick={() => pick(s.mmsi)}>
    <span class="sea">{@render glyph(s, true, placeAge(s, clockMs)?.unsure)}</span>
    <b title={shipName(s)}>{shipName(s)}</b>
    <span class="tag">Your ship</span>
    {@render second(s, true)}
  </button>
{/snippet}

{#snippet card(s: Ship)}
  <div class="card">
    {#if settled && s.mmsi === mine}
      <p class="refused"><button class="no" title="Guess which ship you are on again" onclick={() => onNotMine(s.mmsi, true)}>Not my ship</button></p>
    {:else if refused.has(s.mmsi)}
      <p class="refused">Not my ship <button class="no" title="Let the guess pick this ship again" onclick={() => onNotMine(s.mmsi, false)}>Undo</button></p>
    {:else if s.mmsi !== own?.mmsi}
      <p class="refused"><button class="no" title="You are on this ship" onclick={() => mark(s.mmsi)}>My ship</button></p>
    {/if}
    {#if looking}
      <p class="looking">{failed ? `Not looked up in Wikidata: ${failed}` : 'Looking it up in Wikidata…'}</p>
    {:else if info?.known}
      <div class="about">
        {#if info.photo}
          <button class="photo" onclick={() => api.openLink(info!.photo_page)} title="Photo: {info.credit}. Opens in the browser"><img src={info.photo} alt="" /></button>
        {/if}
        <div class="what">
          <b>{info.name || shipName(s)}</b>
          {#if info.about}<span>{info.about}</span>{/if}
          <small>From Wikidata{#if info.photo && info.credit}<br />Photo: {info.credit}{/if}</small>
        </div>
      </div>
      {#if infoFacts(info).length}
        <dl class="looked">
          {#each infoFacts(info) as [k, v] (k)}
            <dt>{k}</dt>
            <dd class:fig={!WORDS.has(k)}>{v}</dd>
          {/each}
        </dl>
      {/if}
    {/if}
    <dl>
      {#each facts(s) as [k, v] (k)}
        <dt>{k}</dt>
        <dd class:fig={!WORDS.has(k)}>{v}</dd>
      {/each}
    </dl>
    <div class="links">
      {#each shipLinks(s.mmsi, info) as l (l.label)}
        <button class="linkish" onclick={() => api.openLink(l.url)} title="Opens in the browser">{l.label}<Icon name="external" size={16} /></button>
      {/each}
    </div>
  </div>
{/snippet}

{#snippet mapCell()}
  <div class="map">
    <div class="mapbody">
      <ShipsMap bind:this={map_el} {hoverId} onHover={hoverOnMap} nowMs={clockMs} {ships} {wakes} {own} {close} {site} {logged} {palette} picked={pickedMmsi} onPick={mapPick} onClear={() => (pickMmsi = null)} />
    </div>
  </div>
{/snippet}

{#snippet rowsCell()}
  <div class="side" style="--hue:{hue}">
    <div class="views wide" role="tablist">
      <button role="tab" aria-selected={tab === 'near'} class:on={tab === 'near'} onclick={() => (tab = 'near')} title="Ships heard now, from AIS: each ship sends its own name, position and speed"><Icon name="ship" size={14} />Near</button>
      <button role="tab" aria-selected={tab === 'earlier'} class:on={tab === 'earlier'} onclick={() => (tab = 'earlier')} title="Ships heard on earlier days"><Icon name="clock" size={14} />Earlier</button>
    </div>
    <div class="scroll" bind:this={list_el}>
      {#if tab === 'near'}
        {#if own && settled}
          {@render yourShip(own)}
          {#if picked && picked.mmsi === own.mmsi}{@render card(picked)}{/if}
        {:else if own}
          <div class="own guess" class:hl={own.mmsi === hoverId} data-mmsi={own.mmsi} role="group" onpointerenter={() => (hoverId = own!.mmsi)} onpointerleave={() => (hoverId = null)}>
            <Icon name="anchor" size={16} />
            <span>You may be on <button class="name" onclick={() => pick(own.mmsi)}>{shipName(own)}</button>{#if !own.name?.trim() && !own.listed}<span class="later">&nbsp;· name comes within 6 minutes</span>{/if}{#if placeAge(own, clockMs)?.old}<br /><small class="later">{lastSeen(own)}</small>{/if}</span>
            <div class="answers">
              <button class="no yes" onclick={() => mark(own.mmsi)}>My ship</button>
              <button class="no" onclick={() => onNotMine(own.mmsi, true)}>Not my ship</button>
              <button class="no" onclick={() => onOnLand(true)}>I'm on land</button>
            </div>
          </div>
          {#if picked && picked.mmsi === own.mmsi}{@render card(picked)}{/if}
        {:else if onLand}
          <div class="own none">
            <Icon name="pin" size={16} />
            <span>On land</span>
            <button class="no" title="Guess which ship you are on again" onclick={() => onOnLand(false)}>I'm on a ship</button>
          </div>
        {:else if ships.length}
          <div class="own none">
            <Icon name="anchor" size={16} />
            <span>No ship stands out as yours</span>
            <button class="no" onclick={() => onOnLand(true)}>I'm on land</button>
          </div>
        {/if}
        {#each groups as g (g.title)}
          <h3 class="sect">{g.title}</h3>
          {#each g.rows as r (r.ship.mmsi)}
            {@const s = r.ship}
            {@render row(s, r.km, r.bearing)}
            {#if s.mmsi === pickedMmsi}{@render card(s)}{/if}
          {/each}
        {:else}
          {#if !own}
            <div class="empty big">
              <Icon name="ship" size={40} />
              <p>{receiving ? 'Listening for AIS on 161.975 and 162.025 MHz · no ships yet' : 'Not receiving AIS'}</p>
            </div>
          {/if}
        {/each}
        {#if stations.length}<p class="quiet">Shore station{stations.length === 1 ? '' : 's'} heard: {stations.map(shipName).join(', ')}</p>{/if}
      {:else}
        {#each days as d (d.day)}
          <h3 class="sect">{dayWord(d.day, clockMs)}</h3>
          {#each d.ships as s (s.mmsi)}
            <div class="row seen">
              {@render glyph(s)}
              <b title={shipName({ ...s, listed: listed[s.mmsi] })}>{shipName({ ...s, listed: listed[s.mmsi] })}</b>
              <span class="r">{clock(s.first_ms)}</span>
              <small class="say"><span title={seenLine(s)}>{seenLine(s)}</span></small>
            </div>
          {/each}
        {:else}
          <p class="empty">Nothing yet. Every ship heard stays here for {SHIP_DAYS} days.</p>
        {/each}
      {/if}
    </div>
    <div class="tape" class:on={tape && !tape.full}>
      <Icon name={tape ? 'stop' : 'record'} size={14} />
      <span title={tape?.path ?? lastTape ?? 'Both ship channels to a file, to test the decoder at home'}>{tapeWord(tape, lastTape)}</span>
      <button onclick={() => onTape(!tape)}>{tape ? 'Stop' : 'Record the signal'}</button>
    </div>
    <MiniWaterfall {waterfall} onOpen={onSeeRadio} />
  </div>
{/snippet}

<div class="ships">
  <MapSplit {share} {onShare} map={mapCell} rows={rowsCell} />
</div>

<style>
  .ships {
    position: absolute;
    inset: 0;
    z-index: 20;
    container: ships / inline-size;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 0 2px 6px;
    background: var(--ground);
    /* covers the shadows of the panes it lies over */
    box-shadow: 0 0 0 9px var(--ground);
  }
  .map {
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }
  .mapbody {
    position: relative;
    flex: 1;
    min-height: 0;
  }
  .side {
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }
  .scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  .own {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 4px 2px;
    padding: 8px 10px;
    border-radius: var(--r);
    background: color-mix(in srgb, var(--yellow) 14%, var(--ground));
    color: var(--yellow);
    font-size: 13px;
  }
  .own span {
    flex: 1;
    min-width: 0;
    color: var(--fg);
  }
  /* the answers beside a name leave it no room: they go on a line of their own, from edge to edge of the box */
  .own.guess {
    flex-wrap: wrap;
  }
  .own.guess span {
    flex-basis: calc(100% - 24px);
  }
  .answers {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    width: 100%;
  }
  .answers .no {
    flex: 1 1 auto;
    padding: 4px 5px;
    white-space: nowrap;
  }
  .own.none {
    background: none;
    color: var(--fg-dim);
  }
  .own.none span {
    color: var(--fg-dim);
  }
  .own .name {
    text-align: left;
    padding: 0;
    border: 0;
    background: none;
    color: var(--yellow);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
  .tape {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 14px;
    border-top: 1px solid var(--raise);
    font-size: 12px;
    color: var(--fg-dim);
  }
  .tape.on {
    color: var(--fg);
  }
  .tape span {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tape button {
    padding: 3px 8px;
    border: 1px solid var(--muted);
    border-radius: var(--r-sm);
    background: none;
    color: var(--fg-dim);
    font-size: 12px;
    cursor: pointer;
  }
  .tape button:hover {
    background: var(--raise);
    color: var(--fg);
  }
  .later {
    color: var(--fg-dim);
  }
  .own .no,
  .refused .no {
    padding: 3px 8px;
    border: 1px solid var(--muted);
    border-radius: var(--r-sm);
    background: none;
    color: var(--fg-dim);
    font-size: 12px;
    cursor: pointer;
  }
  .own .no:hover,
  .refused .no:hover {
    background: var(--raise);
    color: var(--fg);
  }
  .own .yes,
  .own .yes:hover {
    border-color: var(--yellow);
    color: var(--yellow);
  }
  .quiet {
    margin: 0;
    padding: 8px 14px;
    font-size: 12.5px;
    color: var(--fg-dim);
  }
  .row {
    display: grid;
    grid-template-columns: 46px minmax(0, 1fr) auto;
    gap: 1px 10px;
    align-items: center;
    width: calc(100% - 8px);
    margin: 0 4px 2px;
    padding: 8px 10px;
    border: 0;
    border-radius: var(--r);
    background: none;
    color: var(--fg);
    font-size: 14px;
    text-align: left;
  }
  button.row {
    cursor: pointer;
  }
  button.row:hover,
  .row.picked {
    background: var(--raise);
  }
  /* pointed at, here or on the map */
  button.row.hl {
    background: color-mix(in srgb, var(--fg) 8%, var(--raise));
  }
  .own.guess.hl {
    background: color-mix(in srgb, var(--yellow) 26%, var(--ground));
  }
  /* the picked row and its card under it are one box */
  .row.picked {
    margin-bottom: 0;
    border-radius: var(--r) var(--r) 0 0;
  }
  .row b {
    font-weight: 700;
    color: var(--fg-bright);
  }
  .row b,
  .say span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .row .r {
    font-weight: 600;
    white-space: nowrap;
  }
  .row .r.close {
    font-weight: 800;
    color: var(--fg-bright);
  }
  .way {
    width: 10px;
    height: 10px;
    margin-left: 5px;
  }
  /* the second line, one line at any width: what the ship is, and at the end what it does */
  .say {
    grid-column: 2 / -1;
    display: flex;
    justify-content: space-between;
    gap: 10px;
    min-width: 0;
    font-size: 12.5px;
    color: var(--fg-dim);
  }
  .say .end {
    flex: none;
  }
  .say.old {
    color: var(--orange);
  }
  .say.pass {
    font-weight: 700;
    color: var(--fg-bright);
  }
  .glyph {
    grid-row: 1 / 3;
    width: 46px;
    height: 26px;
  }
  /* it may have left the place it is drawn at */
  .glyph.outline path {
    fill: none;
    stroke: var(--fg-dim);
    stroke-width: 1.6;
  }
  /* your ship, on the water */
  .row.yours {
    grid-template-columns: minmax(0, 1fr) auto;
    padding: 0 12px 10px;
    overflow: hidden;
    background: var(--raise);
  }
  .yours .sea {
    grid-column: 1 / -1;
    display: flex;
    justify-content: center;
    align-items: flex-end;
    height: 92px;
    margin: 0 -12px 7px;
    border-bottom: 3px solid color-mix(in srgb, var(--accent) 60%, var(--panel));
    background: color-mix(in srgb, var(--accent) 18%, var(--panel));
  }
  .yours .glyph {
    width: 150px;
    height: 84px;
    margin-bottom: -3px;
  }
  .yours b {
    font-size: 17px;
    font-weight: 800;
  }
  .yours .tag {
    font-size: 12px;
    font-weight: 700;
    color: var(--yellow);
  }
  .yours .say {
    grid-column: 1 / -1;
  }
  /* the list under the map (`STACK_UNDER`) is short: your ship is a row like the others */
  @container ships (max-width: 999px) {
    .row.yours {
      grid-template-columns: 46px minmax(0, 1fr) auto;
      padding: 8px 10px;
    }
    .yours .sea {
      display: contents;
    }
    .yours .glyph {
      width: 46px;
      height: 26px;
      margin: 0;
    }
    .yours b {
      font-size: 14px;
    }
    .yours .say {
      grid-column: 2 / -1;
    }
  }
  .refused {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 8px;
    font-size: 13px;
    color: var(--fg-dim);
  }
  .card {
    margin: 0 4px 2px;
    padding: 6px 10px 12px;
    border-radius: 0 0 var(--r) var(--r);
    background: var(--raise);
  }
  .own + .card {
    border-radius: var(--r);
  }
  .about {
    display: flex;
    gap: 12px;
    margin: 4px 0 10px;
  }
  .photo {
    flex: none;
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
  }
  .photo img {
    display: block;
    width: 150px;
    max-height: 120px;
    object-fit: cover;
    border-radius: var(--r-sm);
  }
  .what {
    display: grid;
    align-content: start;
    gap: 3px;
    min-width: 0;
    font-size: 13px;
    overflow-wrap: anywhere;
  }
  .looking {
    margin: 4px 0 10px;
    font-size: 13px;
    color: var(--fg-dim);
  }
  .looked {
    margin-bottom: 10px;
    padding-bottom: 10px;
    border-bottom: 1px solid var(--muted);
  }
  .what small {
    font-size: 11.5px;
    color: var(--fg-dim);
  }
  .links {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 16px;
    margin-top: 8px;
  }
  .links:empty {
    display: none;
  }
  .linkish {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font-size: 13px;
    cursor: pointer;
  }
  dl {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 3px 14px;
    margin: 0;
    font-size: 13px;
  }
  dt {
    color: var(--fg-dim);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .sect {
    margin: 0;
    padding: 12px 14px 4px;
    font-size: 12px;
    font-weight: 600;
    color: var(--fg-dim);
  }
  .empty {
    margin: 0;
    padding: 14px;
    font-size: 13px;
    color: var(--fg-dim);
  }
  .empty.big {
    display: grid;
    justify-items: center;
    gap: 10px;
    padding: 36px 24px;
    text-align: center;
  }
  .empty.big :global(svg) {
    opacity: 0.3;
  }
  .empty.big p {
    margin: 0;
  }
  .fig {
    font-family: var(--sans);
    font-variant-numeric: tabular-nums;
  }
</style>
