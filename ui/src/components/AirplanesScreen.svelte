<script lang="ts">
  // Everything about aircraft, for someone who has never heard of a band: a map, and each plane with what is known
  // about it from every source. Covers `main`; App owns the radio and tells this screen whether it is listening.
  import * as unit from '../lib/units.svelte';
  import MapSplit from './MapSplit.svelte';
  import type { Aboard } from '../lib/ships';
  import AircraftMap from './AircraftMap.svelte';
  import PlaneArt from './PlaneArt.svelte';
  import { lookOf, type Look } from '../lib/planeart';
  import { planeKinds } from '../lib/planetypes.svelte';
  import Icon from './Icon.svelte';
  import { tick, untrack } from 'svelte';
  import { askUntil } from '../lib/again';
  import * as api from '../lib/api';
  import type { Snippet } from 'svelte';
  import type { AcarsMessage, Aircraft, Airport, Flight, PlaneInfo, PlanePhoto, TrackPoint } from '../lib/api';
  import { acarsTime, filterMessages } from '../lib/acars';
  import { compassLetters, compassWord } from '../lib/radio';
  import { kmBetween } from '../lib/repeaters';
  import { bandWord, HEIGHT_BANDS, heightBand, type HeightBand, aircraftFacts, climbOf, noPlaceSay, fmtClimb, aircraftRows, filterFlights, flightDays, flightLine, flightName, isAlarm, mapFrame, nearSite, startFrame, waitSay, heardAgo, fmtAlt, SITE_FAR_KM, pickedFirst, planeKind, tracksToDraw, trailRunsKept, type Trails } from '../lib/adsb';
  import { antennaSay, airportLabel, airportPins, friendlyCallsign, isFrom, placedSenders, lookupLinks, messageReading, messageSender, messageTitle, planeName, positionsIn, routeOf, routeText, talkGuess, usualLeg, hearingSay, channelKey, channelRows, countCalls, COMMON_CHANNELS, COMMON_SOURCE, EVERY_AIRFIELD, nearYou, NEAR_LIST_KM, type CallLog, type Hearing, type Talk } from '../lib/airplanes';
  import { toKm, type Palette, type Site } from '../lib/terrain';

  interface Props {
    live: Aircraft[];
    /** the radio's waterfall, under the list while watching */
    waterfall?: Snippet;
    messages: AcarsMessage[];
    trails: Trails;
    site: Site | null;
    /** your ship from Marine, drawn on the map */
    ship: Aboard | null;
    /** where the map opens before any plane has a position */
    start: Site | null;
    /** the dongle is there and works */
    radioOn: boolean;
    listening: Talk | null;
    /** what the channel has given since Listen */
    hearing: Hearing;
    /** carriers the radio sees in its capture now, and where the capture sits: lights on the airport's channels */
    signals: { hz: number }[];
    capture: { center: number; half: number };
    playing: boolean;
    recording: boolean;
    /** The record button's blink: lit on even seconds while recording. */
    recLit: boolean;
    palette: Palette;
    onListen: (t: Talk) => void;
    onListenAirport: (a: Airport) => void;
    onStopListening: () => void;
    onRecord: () => void;
    onSettings: () => void;
    /** the rows' share of the width, App's own panel share: the map is the waterfall's place */
    share: number;
    onShare: (share: number, save: boolean) => void;
  }
  let { live, messages, waterfall, trails, site, ship, start, radioOn, listening, hearing, signals, capture, playing, recording, recLit, palette, onListen, onListenAirport, onStopListening, onRecord, onSettings, share, onShare }: Props = $props();

  const FLIGHT_DAYS = 60;
  const FLIGHTS_REFRESH_MS = 60_000;
  const MY_MESSAGES = 8;

  let tab = $state<'now' | 'channels' | 'messages' | 'earlier'>('now');
  let pickId = $state<string | null>(null);
  /** the plane pointed at, on the map or in the list: both light it */
  let hoverId = $state<string | null>(null);
  /** the height pointed at in the key: its planes stand out on the map and in the list */
  let hoverBand = $state.raw<HeightBand | null>(null);
  let list_el = $state<HTMLElement | undefined>();
  let pickedMessage = $state<number | null>(null);
  /** The open plane's message list and its facts, folded under the card's foot line. */
  let msgsOpen = $state(false);
  let moreOpen = $state(false);
  // while listening the map is what it was when the radio left: nothing here is passed off as live
  let frozen = $state.raw<Aircraft[]>([]);
  let frozenAt = $state(0);
  const timeOfDay = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const agoShort = (at: number, now: number) => (now - at < 60_000 ? 'just now' : `${Math.round((now - at) / 60_000)} min`);
  // after listening, the planes from before stay until heard again or `CARRY_MS` passes, so the screen is as it was
  const CARRY_MS = 120_000;
  let carried = $state.raw<Aircraft[]>([]);
  let wasListening = false;
  $effect(() => {
    const on = !!listening;
    if (wasListening && !on) {
      carried = untrack(() => frozen);
      setTimeout(() => (carried = []), CARRY_MS);
    }
    wasListening = on;
    if (!on) {
      frozen = live;
      frozenAt = Date.now();
    }
  });
  let carriedIds = $derived(new Set(carried.filter((c) => !live.some((a) => a.icao === c.icao)).map((c) => c.icao)));
  // a plane heard again starts with no name until it says it; what it said before fills the gap
  let list = $derived.by(() => {
    if (listening) return frozen;
    const before = new Map(carried.map((c) => [c.icao, c]));
    const named = live.map((a) => {
      const c = before.get(a.icao);
      return c && (!a.callsign || !a.category) ? { ...a, callsign: a.callsign ?? c.callsign, category: a.category ?? c.category, registration: a.registration ?? c.registration } : a;
    });
    return [...named, ...carried.filter((c) => carriedIds.has(c.icao))];
  });
  // null on a trip, when the planes heard are nowhere near the saved location
  let placed = $derived(list.some((a) => a.lat !== null));
  let here = $derived(!placed && site && start && kmBetween(site, start) > SITE_FAR_KM ? null : nearSite(list, site));
  let rows = $derived(aircraftRows(list, here, true));
  // each plane's kind and airline, for the list and the map; a type is asked for once, when the plane is first heard
  planeKinds.load();
  let icaos = $derived(list.map((a) => a.icao).sort().join(' '));
  $effect(() => {
    if (planeKinds.saved && icaos) planeKinds.ask(icaos.split(' '));
  });
  let looks = $derived(new Map<string, Look>(list.map((a) => [a.icao, lookOf(a, planeKinds.known[a.icao])])));
  // "the last N s ago" ticks while listening
  let nowMs = $state(Date.now());
  $effect(() => {
    if (!listening) return;
    const t = setInterval(() => (nowMs = Date.now()), 1000);
    return () => clearInterval(t);
  });
  let picked = $derived(rows.find((r) => r.a.icao === pickId) ?? null);

  let lit = $derived(hoverBand ? new Set(list.filter((a) => heightBand(a.alt_ft) === hoverBand).map((a) => a.icao)) : null);

  function hoverOnMap(icao: string | null) {
    hoverId = icao;
    // its row may be out of sight; an open card being read stays where it is
    if (icao && !pickId && !airportPick) list_el?.querySelector(`[data-icao="${icao}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  // ── before the first plane ──────────────────────
  const TOWERS_SHOWN = 2;
  let none = $derived(!list.length);
  let waitedMs = $state(0);
  let clock = $state(Date.now());
  $effect(() => {
    if (!none || listening || !radioOn) return;
    const from = Date.now();
    waitedMs = 0;
    const t = setInterval(() => {
      clock = Date.now();
      waitedMs = clock - from;
    }, 1000);
    return () => clearInterval(t);
  });
  let wait = $derived(waitSay(waitedMs));
  /** the plane heard last, from the log, and its last position */
  let last = $state.raw<{ f: Flight; at: TrackPoint | null } | null>(null);
  $effect(() => {
    if (placed) return;
    let stale = false;
    api.airFlights(FLIGHT_DAYS).then(async (fs) => {
      if (!fs.length) return;
      const newest = (l: Flight[]) => l.reduce((a, b) => (b.last_ms > a.last_ms ? b : a));
      const on = fs.filter((f) => f.points);
      const f = newest(on.length ? on : fs);
      const pts = f.points ? await api.airTrack(f.icao, f.first_ms, f.last_ms) : [];
      if (!stale) last = { f, at: pts[pts.length - 1] ?? null };
    });
    return () => (stale = true);
  });
  let opensAt = $derived<Site | null>(start ?? (last?.at ? { lat: last.at.la, lon: last.at.lo } : null));
  let lastLine = $derived(last && [friendlyCallsign(flightName(last.f)), fmtAlt(last.at?.a ?? null), last.at && here ? `${unit.far(kmBetween(here, { lat: last.at.la, lon: last.at.lo }))} away` : ''].filter(Boolean).join(' · '));

  // ── airports ────────────────────────────────────
  let airports = $state.raw<Airport[]>([]);
  let airportsAt = '';
  // where the airports are looked up from: the user, else the first plane placed
  let at = $derived.by(() => {
    const first = list.find((a) => a.lat !== null);
    return here ?? (first ? { lat: first.lat!, lon: first.lon! } : opensAt);
  });
  $effect(() => {
    if (!at) return;
    const key = `${at.lat.toFixed(0)},${at.lon.toFixed(0)}`;
    if (key === airportsAt) return;
    airportsAt = key;
    api.airportsNear(at.lat, at.lon).then((a) => (airports = a));
  });

  // ── the picked plane, from each source ──────────
  let itsMessages = $derived(picked ? messages.filter((m) => isFrom(m, picked!.a)).slice(0, MY_MESSAGES) : []);
  let route = $derived(routeOf(itsMessages));
  let routeAirports = $state.raw<Airport[]>([]);
  let knownAirports = $derived([...airports, ...routeAirports]);
  // calls per channel while the radio sits on the air band: a channel going busy is one call
  let callLog = $state.raw<Record<string, CallLog>>({});
  let wasBusy = new Set<string>();
  $effect(() => {
    const busy = [...airports, EVERY_AIRFIELD].flatMap((a) => channelRows(a, capture, signals, {}).filter((r) => r.busy).map((r) => channelKey(r.channel)));
    callLog = countCalls(untrack(() => callLog), busy, wasBusy, Date.now());
    wasBusy = new Set(busy);
  });
  /** the airport whose card is open: click one on the map */
  let airportPick = $state<string | null>(null);
  let pickedAirport = $derived(airportPick ? knownAirports.find((a) => a.ident === airportPick) ?? null : null);
  function pickAirport(id: string) {
    airportPick = airportPick === id ? null : id;
    if (airportPick) { pickId = null; tab = 'now'; list_el?.scrollTo(0, 0); }
  }
  /** A pin on the map: its card opens and the radio hears the airport. Clicking the open one only closes the card. */
  function mapAirport(id: string) {
    pickAirport(id);
    const a = airportPick ? knownAirports.find((k) => k.ident === airportPick) : null;
    if (a) onListenAirport(a);
  }
  // the Channels tab: airports near you folded to a row each, and the board every airfield shares
  let near = $derived(nearYou(airports, at));
  let towers = $derived(here ? near.filter((n) => n.a.channels.some((c) => c.kind === 'TWR')).slice(0, TOWERS_SHOWN) : []);
  let placeOpen = $state<string | null>(null);
  let everyOpen = $state(false);
  const NEAR_AIRPORT_KM = 30;
  let nearAirport = $derived(pickedAirport ? rows.filter((r) => r.a.lat !== null && kmBetween({ lat: r.a.lat!, lon: r.a.lon! }, pickedAirport!) < NEAR_AIRPORT_KM) : []);
  $effect(() => {
    if (route) api.airportsByCode([route.from, route.to]).then((a) => (routeAirports = a));
  });
  let talk = $derived(picked ? talkGuess(picked.a, airports, route?.to ?? null) : null);
  let pinned = $derived(itsMessages.find((m) => m.id === pickedMessage && positionsIn(m).length));
  let pins = $derived(pinned ? positionsIn(pinned) : []);
  function pickPlane(icao: string) {
    pickId = pickId === icao ? null : icao;
    airportPick = null;
    list_el?.scrollTo(0, 0);
    pickedMessage = null;
    msgsOpen = false;
    moreOpen = false;
    flight = null;
    track = [];
    tab = 'now';
  }
  let map_el = $state<ReturnType<typeof AircraftMap>>();
  /** Picked in the list, where the plane may be off the map: the map moves to hold it. */
  function pickInList(icao: string) {
    pickPlane(icao);
    if (pickId) showOnMap(icao);
  }
  async function showOnMap(icao: string) {
    // an earlier flight's path framed the map until now
    await tick();
    map_el?.show(icao);
  }

  // ── messages, each leading to its plane ─────────
  let query = $state('');
  let shownMessages = $derived(filterMessages(messages.filter((m) => m.text), query));
  let openMessage = $state<number | null>(null);
  let planeOf = $derived(placedSenders(list));
  function pickRow(m: AcarsMessage, key: number) {
    const p = planeOf(m);
    if (p) {
      pickId = p.icao;
      pickedMessage = m.id;
      flight = null;
      track = [];
      tab = 'now';
      showOnMap(p.icao);
    } else openMessage = openMessage === key ? null : key;
  }

  // ── earlier flights ─────────────────────────────
  let flights = $state.raw<Flight[]>([]);
  let flightQuery = $state('');
  let flight = $state.raw<Flight | null>(null);
  let track = $state.raw<TrackPoint[]>([]);
  let shownFlights = $derived(flightDays(filterFlights(flights, flightQuery), Date.now()));
  $effect(() => {
    if (tab !== 'earlier') return;
    const load = () => api.airFlights(FLIGHT_DAYS).then((f) => (flights = f));
    load();
    const t = setInterval(load, FLIGHTS_REFRESH_MS);
    return () => clearInterval(t);
  });
  function pickFlight(f: Flight) {
    const same = flight?.icao === f.icao && flight.first_ms === f.first_ms;
    flight = same ? null : f;
    track = [];
    pickId = null;
    if (!same) api.airTrack(f.icao, f.first_ms, f.last_ms).then((t) => (track = t));
  }
  function goTab(t: typeof tab) {
    tab = t;
    if (t !== 'earlier') {
      flight = null;
      track = [];
    }
    if (t !== 'now') pickedMessage = null;
  }

  // ── the map ─────────────────────────────────────
  let pinPoints = $derived<TrackPoint[]>(pins.map((p) => ({ la: p.lat, lo: p.lon, t: 0 })));
  let zero: Site | null = null;
  let frame = $derived.by(() => {
    const f = mapFrame(flight ? [] : list, [...track, ...pinPoints], zero) ?? (opensAt ? startFrame(opensAt, zero) : null);
    if (f) zero = f.centre;
    return f;
  });
  let mapPlanes = $derived(frame ? frame.planes.map((p) => ({ ...p, name: shortName(list.find((a) => a.icao === p.icao)) ?? p.name, look: looks.get(p.icao) })) : []);
  function shortName(a: Aircraft | undefined): string | undefined {
    return a?.callsign ? friendlyCallsign(a.callsign) : undefined;
  }
  let mapTracks = $derived.by(() => {
    if (!frame) return {};
    const c = frame.centre;
    const now = Date.now();
    if (flight) return { [flight.icao]: trailRunsKept(track, c, now, Infinity) };
    return tracksToDraw(trails, frame.planes, selected, c, now);
  });
  // a public database's answer for the plane opened, asked once per opening
  let pickedIcao = $derived(picked?.a.icao ?? null);
  let info = $state.raw<PlaneInfo | null>(null);
  let asked = $state(false);
  /** why there is no answer yet */
  let failed = $state('');
  $effect(() => {
    const icao = pickedIcao;
    info = null;
    asked = false;
    failed = '';
    if (!icao) return;
    return askUntil(
      () => api.planeInfo(icao),
      (i) => {
        info = i;
        asked = true;
        failed = '';
        if (i?.icao_type) planeKinds.learn(icao, i.icao_type);
      },
      (why) => {
        failed = why;
        asked = true;
      },
    );
  });
  // no photo there: a free one, once it is known which aircraft this is
  let photoOf = $derived(asked && !info?.photo ? (picked?.a.registration ?? info?.registration ?? null) : null);
  let photo = $state.raw<PlanePhoto | null>(null);
  $effect(() => {
    const registration = photoOf;
    // an answer after a failure: the network is back, so the photo is asked for again
    void info;
    photo = null;
    if (!registration) return;
    let stale = false;
    api.planePhoto(registration).then((p) => stale || (photo = p)).catch(() => {});
    return () => (stale = true);
  });
  // the flight's usual airports, for a plane whose messages have not said its route
  let pickedCall = $derived(picked?.a.callsign ?? null);
  let usual = $state.raw<{ codes: string[]; airports: Airport[] } | null>(null);
  $effect(() => {
    const call = pickedCall;
    usual = null;
    if (!call) return;
    let stale = false;
    (async () => {
      const codes = await api.usualRoute(call);
      const airports = codes.length ? await api.airportsByCode(codes) : [];
      if (!stale) usual = { codes, airports };
    })().catch(() => {});
    return () => (stale = true);
  });
  let leg = $derived(picked && usual && !route ? usualLeg(usual.codes, usual.airports, picked.a) : null);
  let mapAirports = $derived.by(() => {
    if (!frame) return [];
    const lit = new Set(airports.filter((a) => channelRows(a, capture, signals, {}).some((r) => r.busy)).map((a) => a.ident));
    return airportPins(airports, frame.centre, frame.view).map((p) => ({ ...p, hit: talk?.airport.ident === p.id || listening?.airport.ident === p.id, busy: lit.has(p.id) }));
  });
  let mapPins = $derived(frame ? pins.map((p) => { const [x, y] = toKm(frame!.centre, p.lon, p.lat); return { x, y }; }) : []);
  let selected = $derived(flight?.icao ?? pickId);
</script>

{#snippet reading(m: AcarsMessage)}
  {@const r = messageReading(m, knownAirports)}
  <span class="read">
    {#each r.facts as f (f.label)}<span class="fact"><span class="dim">{f.label}</span> {f.value}</span>{/each}
    {#if r.note}<span class="dim note">{r.note}</span>{/if}
    {#if m.text}<pre class="copy">{m.text}</pre>{/if}
  </span>
{/snippet}

{#snippet now(t: Talk, word: string)}
  <!-- what plays, what was heard on it, and the way out: the same row in an airport's card and a plane's -->
  <div class="now">
    <button class="play" class:on={playing} onclick={onStopListening} aria-label="Stop listening" title="Stop listening: the planes come back"><Icon name="stop" size={16} /></button>
    <div class="said" title={t.why}>
      <b>{t.follow && !hearing.talking ? 'Waiting for a call' : word}</b>
      <span class="dim">{hearingSay(hearing, nowMs)}</span>
    </div>
    <button class="rec" class:on={recLit} onclick={onRecord} aria-label={recording ? 'Stop recording' : 'Record'} title={recording ? 'Stop recording' : 'Record what you hear to a file'}><Icon name="record" size={16} /></button>
  </div>
{/snippet}

{#snippet board(a: Airport)}
  <!-- the airport's channels: a light while a carrier is on one, and when it was last heard -->
  {@const rs = channelRows(a, capture, signals, callLog)}
  {@const mine = listening?.airport.ident === a.ident ? listening : null}
  <div class="board">
    {#if mine}
      {@render now(mine, rs.find((r) => r.channel.mhz === mine.channel.mhz)?.word ?? mine.name)}
    {:else}
      <div class="now">
        <button class="play" onclick={() => onListenAirport(a)} aria-label="Listen" title="Play whichever of its channels is busy"><Icon name="play" size={16} /></button>
        <div class="said"><b>{a.size === 'C' ? 'Hear the centre site' : 'Hear the airport'}</b></div>
      </div>
    {/if}
    {#each rs as r (r.channel)}
      <button class="chan" class:busy={r.busy} class:on={mine?.channel.mhz === r.channel.mhz && (!mine.follow || hearing.talking)} class:far={!r.inReach} onclick={() => onListen({ airport: a, channel: r.channel, name: `${r.word === 'traffic channel' ? r.word : `${a.name} ${r.word}`}`, why: 'You picked it' })} title={r.inReach ? (r.busy ? 'Someone is on it now' : r.calls ? `${r.calls} ${r.calls === 1 ? 'call' : 'calls'} heard` : 'Quiet now') : 'Out of the radio\'s reach where it sits; click to move there'}>
        <i></i><span>{r.word}</span><span class="fig">{r.channel.mhz.toFixed(3)}</span><span class="fig dim ago">{r.busy ? 'now' : r.lastAt ? agoShort(r.lastAt, nowMs) : ''}</span>
      </button>
    {/each}
    {#if mine && !mine.follow}<button class="linkish all" onclick={() => onListenAirport(a)} title="Play whichever of its channels is busy">{a.size === 'C' ? 'Hear the centre site' : 'Hear the airport'}</button>{/if}
  </div>
{/snippet}

{#snippet mapCell()}
    <div class="map" class:paused={!!listening}>
      <div class="mapbody">
      {#if frame}
        <AircraftMap bind:this={map_el} planes={mapPlanes} centre={frame.centre} fit={frame.view} site={here} {ship} tracks={mapTracks} {selected} onpick={pickPlane} {hoverId} onhover={hoverOnMap} {lit} onclear={() => { if (pickId) pickPlane(pickId); }} airports={mapAirports} onairport={mapAirport} pins={mapPins} {palette} />
      {:else}
        <p class="empty">Waiting for the first plane. Planes appear here once the radio hears one.</p>
      {/if}
      <div class="key">
        {#if frame}
          <span class="heights"><span class="lead">Trail: altitude, {unit.heightUnit()}</span>
            {#each HEIGHT_BANDS as b (b.under)}<!-- svelte-ignore a11y_no_static_element_interactions --><span class="sw" class:on={b === hoverBand} onpointerenter={() => (hoverBand = b)} onpointerleave={() => (hoverBand = null)}><i style:--c={b.color}></i>{bandWord(b)}</span>{/each}
          </span>
        {/if}
        {#if pins.length}<span class="pinkey">● Where its message said it was</span>{/if}
        {#if flight}<span>Path of {friendlyCallsign(flightName(flight))}</span>{/if}
        {#if listening && !none}<span title="The radio can only do one thing at a time">Planes as of {timeOfDay(frozenAt)}</span>{/if}
        {#if !site && !ship}<button class="linkish" onclick={onSettings}>Set your location to see distances</button>{/if}
      </div>
      </div>
    </div>
{/snippet}
{#snippet rowsCell()}
    <div class="side" class:watching={!listening}>
      <div class="views wide" role="tablist">
        <button role="tab" aria-selected={tab === 'now'} class:on={tab === 'now'} onclick={() => goTab('now')} title="Planes overhead right now, from ADS-B: each plane broadcasts its own position on 1090 MHz"><Icon name="plane" size={14} />Overhead</button>
        <button role="tab" aria-selected={tab === 'channels'} class:on={tab === 'channels'} onclick={() => goTab('channels')} title="Air channels near you and every airfield's: click one to listen"><Icon name="tower" size={14} />Channels</button>
        <button role="tab" aria-selected={tab === 'messages'} class:on={tab === 'messages'} onclick={() => goTab('messages')} title="ACARS: short texts between planes and their airlines, around 130 MHz"><Icon name="msg" size={14} />Messages</button>
        <button role="tab" aria-selected={tab === 'earlier'} class:on={tab === 'earlier'} onclick={() => goTab('earlier')} title="Flights heard earlier"><Icon name="clock" size={14} />Earlier</button>
      </div>
      <div class="scroll" bind:this={list_el}>
        {#if tab === 'now'}
          {#if pickedAirport}
            <div class="aircard">
              <button class="row picked" onclick={() => pickAirport(pickedAirport!.ident)}>
                <b title={pickedAirport.name}>{pickedAirport.name}</b>
                <span class="r fig">{pickedAirport.iata || pickedAirport.ident}</span>
                <span class="chev"><Icon name="chevronDown" size={16} /></span>
                <small class="line">{pickedAirport.city}{nearAirport.length ? ` · ${nearAirport.length} ${nearAirport.length === 1 ? 'plane' : 'planes'} within ${unit.far(NEAR_AIRPORT_KM)}` : ''}</small>
              </button>
              <div class="card">
                {#if pickedAirport.channels.length}
                  {@render board(pickedAirport)}
                {:else}
                  <span class="dim">No channels listed for this airport</span>
                {/if}
              </div>
            </div>
          {/if}
          {#each pickedFirst(rows, pickId) as r (r.a.icao)}
              {@const open = r.a.icao === pickId}
              {@const climb = climbOf(r.a)}
              <button class="row drawn" class:picked={r.a.icao === pickId} class:hl={r.a.icao === hoverId || lit?.has(r.a.icao)} class:faint={lit && !lit.has(r.a.icao)} class:alarm={isAlarm(r.a)} data-icao={r.a.icao} onpointerenter={() => (hoverId = r.a.icao)} onpointerleave={() => (hoverId = null)} onclick={() => pickInList(r.a.icao)}>
                <span class="art" class:noseup={climb === 'climb'} class:nosedown={climb === 'descend'}><PlaneArt look={looks.get(r.a.icao)!} /></span>
                <b title={planeName(r.a)}>{planeName(r.a)}</b>
                <!-- one slot: how far, else why that is not known now -->
                {#if carriedIds.has(r.a.icao)}<span class="r" title="Heard before you listened; the planes are paused">earlier</span>
                {:else if r.a.lat === null}<span class="r" title={noPlaceSay(r.a)}>{r.a.broadcasting ? 'no location' : 'radar only'}</span>
                {:else if r.km !== null}<span class="r far">{unit.far(r.km)}</span>{/if}
                <span class="chev"><Icon name={r.a.icao === pickId ? 'chevronDown' : 'chevronRight'} size={16} /></span>
                <!-- height at the left, speed at the right, open or closed; the card has the rest -->
                <small class="line">
                  {#if r.a.on_ground}<span><Icon name="level" size={13} />on the ground</span>
                  {:else if r.a.alt_ft !== null}<span>{fmtAlt(r.a.alt_ft)}</span>{/if}
                  {#if r.a.speed_kt !== null}<span class="speed"><Icon name="gauge" size={13} />{unit.speedWhole(r.a.speed_kt)}</span>{/if}
                </small>
              </button>
            {#if r.a.icao === pickId}
              {@const a = r.a}
              <div class="card plane">
              {#if climb || a.heading_deg !== null}
                <div class="line">
                  {#if climb}<span class:up={climb === 'climb'} class:down={climb === 'descend'}>{climb === 'level' ? 'level' : unit.climbRate(a.vrate_fpm!)}</span>{/if}
                  {#if a.heading_deg !== null}<span title={compassWord(a.heading_deg)}><i class="arrow" style:transform={`rotate(${Math.round(a.heading_deg)}deg)`}><Icon name="arrowUp" size={13} /></i>{compassLetters(a.heading_deg)}</span>{/if}
                </div>
              {/if}
              <div class="about">
                {#if info?.photo ?? photo?.photo}<img src={info?.photo ?? photo?.photo} alt="" />{/if}
                <div class="what">
                  {#if info?.maker || info?.model}<b>{[info.maker, info.model].filter(Boolean).join(' ')}</b>{:else if planeKinds.known[a.icao]}<b>{planeKinds.known[a.icao]}</b>{/if}
                  <ul class="bits dim copy">
                    {#each [info?.owner, a.callsign, a.registration ?? info?.registration, info?.year && `Built ${info.year}`, planeKind(a.category)].filter((x, i, all) => x && x !== planeName(a) && all.indexOf(x) === i) as bit (bit)}<li>{bit}</li>{/each}
                    {#if failed}<li>not looked up: {failed}</li>{/if}
                  </ul>
                </div>
                <div class="links">
                  {#each lookupLinks(a.icao, a.callsign, a.registration ?? info?.registration) as l (l.label)}
                    <button class="linkish" onclick={() => api.openLink(l.url)} title="Opens in the browser">{l.label}<Icon name="external" size={16} /></button>
                  {/each}
                </div>
              </div>
              {#if photo}{@const p = photo}<button class="linkish credit" onclick={() => api.openLink(p.page)} title="Opens in the browser">Photo: {[p.by, p.licence].filter(Boolean).join(', ')}</button>{/if}
              {#if route}<p class="route">{routeText(route, routeAirports)}</p>{:else if leg && usual}<p class="route">Usually {routeText(leg, usual.airports)}</p>{/if}
              {#if isAlarm(a)}<p class="alarm">{a.emergency ?? 'Alert from this plane'}</p>{/if}
              <!-- the foot line: the channel (a guess, as loud as a link), the messages, and the rest folded under "More" -->
              <div class="foot">
                {#if talk}
                  {#if listening?.airport.ident !== talk.airport.ident}
                    {@const t = talk}
                    <span class="ch">
                      <button class="play" onclick={() => onListen(t)} aria-label="Listen" title="Listen. A guess: {t.why.toLowerCase()}; planes do not say who they talk to."><Icon name="play" size={16} /></button>
                      Probably talking to {t.name} <span class="fig dim">{t.channel.mhz.toFixed(3)}</span>
                    </span>
                  {/if}
                {:else}
                  <span class="dim" title={(a.alt_ft ?? 0) > 18000 ? 'Planes this high talk to a centre, and no centre site is within reach of here' : 'No channel known for here'}><Icon name="tower" size={13} />no channel known</span>
                {/if}
                {#if itsMessages.length}
                  <button class="fold" class:on={msgsOpen} onclick={() => (msgsOpen = !msgsOpen)}><Icon name="msg" size={13} />{itsMessages.length} {itsMessages.length === 1 ? 'message' : 'messages'}</button>
                {:else}
                  <span class="dim"><Icon name="msg" size={13} />no messages yet</span>
                {/if}
                <button class="fold more" class:on={moreOpen} onclick={() => (moreOpen = !moreOpen)}>More<Icon name={moreOpen ? 'chevronDown' : 'chevronRight'} size={16} /></button>
              </div>
              {#if talk && listening?.airport.ident === talk.airport.ident}{@render board(talk.airport)}{/if}
              {#if msgsOpen && itsMessages.length}
              <div class="sec">
                {#each itsMessages as m (m.at_ms + ':' + m.id)}
                  <button class="msg" class:on={pickedMessage === m.id} onclick={() => (pickedMessage = pickedMessage === m.id ? null : m.id)}>
                    <b>{messageTitle(m, knownAirports)}</b>
                    <small class="dim fig">{acarsTime(m.at_ms).slice(0, 5)}{positionsIn(m).length ? ` · ${positionsIn(m).length} on the map` : ''}</small>
                    {#if pickedMessage === m.id}{@render reading(m)}{/if}
                  </button>
                {/each}
              </div>
              {/if}
              {#if moreOpen}
              <div class="sec">
                <dl>
                  {#each aircraftFacts(a) as f (f.label)}<dt>{f.label}</dt><dd class="copy">{f.value}</dd>{/each}
                </dl>
              </div>
              {/if}
            </div>
            {/if}
          {:else}
            {#if !pickedAirport}
              <div class="empty big">
                <Icon name="plane" size={44} />
                {#if listening}<p><b>Not looking for planes</b></p><p>The radio does one thing at a time. Planes come back when you stop listening.</p>
                {:else if !radioOn}<p><b>The radio is not running</b></p>
                {:else}<p><b>{wait.head}</b></p><p>{wait.text}</p>{/if}
              </div>
              {#if last}
                <button class="row" onclick={() => { const f = last!.f; goTab('earlier'); pickFlight(f); }} title="Show its path">
                  <b>Last plane heard</b><span class="r fig">{heardAgo(clock - last.f.last_ms)}</span><span class="chev"><Icon name="chevronRight" size={16} /></span>
                  <small class="dim" title={lastLine}>{lastLine}</small>
                </button>
              {/if}
              {#if radioOn && !listening}
                {#each towers as n (n.a.ident)}
                  <button class="row" onclick={() => mapAirport(n.a.ident)} title="The radio does one thing at a time: it stops looking for planes until you stop listening">
                    <b title={n.a.name}>{n.a.name}</b><span class="r fig">{n.a.iata || n.a.ident}</span><span class="chev"><Icon name="chevronRight" size={16} /></span>
                    <small class="dim">{unit.far(n.km)} · hear its tower, planes pause</small>
                  </button>
                {/each}
              {/if}
            {/if}
          {/each}
        {:else if tab === 'channels'}
          <p class="sect">Near you</p>
          {#each near as n (n.a.ident)}
            {@const rs = channelRows(n.a, capture, signals, callLog)}
            {@const calls = rs.reduce((t, r) => t + r.calls, 0)}
            <button class="row" class:picked={placeOpen === n.a.ident} onclick={() => (placeOpen = placeOpen === n.a.ident ? null : n.a.ident)}>
              <b title={n.a.name}><i class="lamp" class:on={rs.some((r) => r.busy)}></i>{n.a.name}</b>
              <span class="r fig">{n.a.iata || (n.a.size === 'C' ? '' : n.a.ident)}</span>
              <span class="chev"><Icon name={placeOpen === n.a.ident ? 'chevronDown' : 'chevronRight'} size={16} /></span>
              <small class="dim">{unit.far(n.km)} · {rs.length} {rs.length === 1 ? 'channel' : 'channels'}{calls ? ` · ${calls} ${calls === 1 ? 'call' : 'calls'} heard` : ''}</small>
            </button>
            {#if placeOpen === n.a.ident}<div class="fold">{@render board(n.a)}</div>{/if}
          {:else}
            <p class="empty">{at ? `No airport with a channel within ${unit.far(NEAR_LIST_KM)}.` : 'Set your location to list the airports near you.'}</p>
          {/each}
          <button class="row" class:picked={everyOpen} onclick={() => (everyOpen = !everyOpen)}>
            <b><i class="lamp" class:on={channelRows(EVERY_AIRFIELD, capture, signals, {}).some((r) => r.busy)}></i>Every airfield</b>
            <span class="r"></span>
            <span class="chev"><Icon name={everyOpen ? 'chevronDown' : 'chevronRight'} size={16} /></span>
            <small class="dim" title="Channels every airfield shares: guard, plane to plane, unicom">Guard, plane to plane, unicom</small>
          </button>
          {#if everyOpen}
            <div class="fold">
              {#if listening?.airport.ident === EVERY_AIRFIELD.ident}{@render now(listening, listening.name)}{/if}
              {#each COMMON_CHANNELS as s (s.name)}
                <p class="sect">{s.name}</p>
                <div class="tiles">
                  {#each channelRows({ ...EVERY_AIRFIELD, channels: s.channels }, capture, signals, callLog) as r (r.channel)}
                    <button class="tile" class:busy={r.busy} class:on={listening?.channel.mhz === r.channel.mhz} class:far={!r.inReach} onclick={() => onListen({ airport: EVERY_AIRFIELD, channel: r.channel, name: r.channel.name, why: 'A channel every airfield shares' })} title={r.inReach ? (r.busy ? 'Someone is on it now' : 'Quiet now') : 'Out of the radio\'s reach where it sits; click to move there'}>
                      <span class="fig">{r.channel.mhz.toFixed(3)}</span><i></i>
                      <small>{r.channel.name}{r.calls ? ` · ${r.calls}` : ''}</small>
                    </button>
                  {/each}
                </div>
              {/each}
              <button class="linkish src" onclick={() => api.openLink(COMMON_SOURCE)} title="Opens in the browser">From the FCC's table, 47 CFR 87.187<Icon name="external" size={16} /></button>
            </div>
          {/if}
        {:else if tab === 'messages'}
          <input class="find" bind:value={query} placeholder="Find a flight or a word" aria-label="Find a message" />
          {#each shownMessages as m, i (m.at_ms + ':' + m.id + ':' + m.registration)}
            {@const onMap = planeOf(m)}
            <button class="row" onclick={() => pickRow(m, i)}>
              <b>{messageSender(m)}</b>
              <span class="r fig">{acarsTime(m.at_ms).slice(0, 5)}</span>
              <small class="dim" title={messageTitle(m, knownAirports)}>{messageTitle(m, knownAirports)}{onMap ? ' · on the map' : ''}</small>
              {#if openMessage === i}{@render reading(m)}{/if}
            </button>
          {:else}
            <p class="empty">{query ? 'Nothing matches.' : 'No ACARS messages yet. Planes send them every few minutes at busy times, far fewer at night.'}</p>
          {/each}
        {:else}
          <input class="find" bind:value={flightQuery} placeholder="Find a flight" aria-label="Find a flight" />
          {#each shownFlights as d (d.day)}
            <p class="day">{d.day}</p>
            {#each d.flights as f (f.icao + f.first_ms)}
              <button class="row" class:picked={flight?.icao === f.icao && flight.first_ms === f.first_ms} onclick={() => pickFlight(f)}>
                <b>{friendlyCallsign(flightName(f))}</b>
                <span class="r fig">{acarsTime(f.first_ms).slice(0, 5)}</span>
                <small class="dim" title={flightLine(f)}>{flightLine(f)}</small>
              </button>
            {/each}
          {:else}
            <p class="empty">{flightQuery ? 'Nothing matches.' : 'Nothing yet. Every plane heard stays here for 60 days.'}</p>
          {/each}
        {/if}
      </div>
      {#if !listening && waterfall}
        <div class="sidewf">{@render waterfall()}</div>
      {/if}
    </div>
{/snippet}

<div class="air">
  <MapSplit {share} {onShare} map={mapCell} rows={rowsCell} />
</div>

<style>
  .air {
    position: absolute;
    inset: 0;
    z-index: 20;
    container-type: inline-size;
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
  /* only the planes are old while the radio is elsewhere */
  .map.paused :global(.plane),
  .map.paused :global(.track) {
    opacity: 0.4;
  }
  .side:not(.watching) .row.drawn:not(.picked) {
    opacity: 0.55;
  }
  .now {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 10px;
    align-items: center;
    padding: 2px 0 6px;
  }
  .now .said {
    display: grid;
    min-width: 0;
  }
  .now .said .dim {
    font-size: 12.5px;
  }
  .now .play {
    width: 34px;
    height: 34px;
  }
  .board {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
  .chan {
    display: grid;
    grid-template-columns: 8px minmax(0, 1fr) auto 56px;
    gap: 9px;
    align-items: center;
    padding: 4px 8px;
    border: 0;
    border-radius: var(--r-sm);
    background: none;
    color: var(--fg);
    font-size: 13px;
    text-align: left;
  }
  .chan span:first-of-type::first-letter {
    text-transform: uppercase;
  }
  .chan:hover {
    background: var(--panel);
  }
  .chan i {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--muted);
  }
  .chan.busy i {
    background: var(--green);
  }
  .chan.on {
    background: color-mix(in srgb, var(--accent) 22%, transparent);
    font-weight: 700;
  }
  .chan.far {
    opacity: 0.55;
  }
  .chan .ago {
    text-align: right;
    font-size: 12px;
    font-weight: 500;
  }
  .all {
    justify-self: start;
    margin: 4px 8px 0;
  }
  .lamp {
    display: inline-block;
    width: 7px;
    height: 7px;
    margin-right: 7px;
    border-radius: 50%;
    background: var(--muted);
    vertical-align: 1px;
  }
  .lamp.on {
    background: var(--green);
  }
  .fold {
    padding: 2px 14px 10px;
    border-bottom: 1px solid var(--raise);
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
    gap: 5px;
  }
  .tile {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: center;
    padding: 5px 8px;
    border: 1px solid var(--muted);
    border-radius: var(--r);
    background: var(--ground);
    color: var(--fg);
    font: inherit;
    font-size: 13px;
    text-align: left;
    cursor: pointer;
  }
  .tile i {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--muted);
  }
  .tile small {
    grid-column: 1 / -1;
    color: var(--fg-dim);
    font-size: 11.5px;
  }
  .tile.busy i {
    background: var(--green);
  }
  .tile.on {
    border-color: var(--accent);
  }
  .tile.far {
    opacity: 0.55;
  }
  .src {
    margin-top: 8px;
  }
  .aircard .card {
    padding-top: 4px;
  }
  .play,
  .rec {
    display: grid;
    place-items: center;
    border-radius: 50%;
    background: transparent;
    cursor: pointer;
  }
  .play {
    width: 40px;
    height: 40px;
    border: 1px solid var(--accent);
    color: var(--accent);
  }
  .play.on {
    background: var(--accent);
    color: var(--on);
  }
  .rec {
    width: 32px;
    height: 32px;
    border: 1px solid var(--muted);
    color: var(--red);
  }
  .rec.on {
    border-color: var(--red);
    background: var(--red);
    color: var(--on);
  }
  .play :global(svg),
  .rec :global(svg) {
    fill: currentColor;
  }
  .about {
    display: flex;
    gap: 10px;
    align-items: center;
  }
  .about img {
    width: 96px;
    border-radius: var(--r-sm);
  }
  .about .what {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .credit {
    align-self: flex-start;
    font-size: 12px;
    text-align: left;
  }
  .bits {
    margin: 2px 0 0;
    padding-left: 16px;
    font-size: 12px;
    line-height: 1.5;
  }
  .links {
    display: grid;
    gap: 5px;
    justify-items: end;
    font-size: 12px;
  }
  /* a photo, the details and the links do not fit side by side in a narrow panel: the links go under them */
  .card.plane {
    container-type: inline-size;
  }
  @container (max-width: 330px) {
    .about:has(img) {
      flex-wrap: wrap;
    }
    .about:has(img) .links {
      flex: 0 0 100%;
      display: flex;
      flex-wrap: wrap;
      gap: 4px 12px;
    }
  }
  .links .linkish {
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }
  .heights {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
  }
  /* they touch, so nothing flickers on the way from one height to the next */
  .heights .sw {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 6px;
    border-radius: var(--r-sm);
    cursor: default;
  }
  .heights .sw.on {
    background: var(--raise);
    color: var(--fg-bright);
  }
  .heights i {
    width: 14px;
    height: 4px;
    border-radius: var(--r-sm);
    /* as the smoke is mixed on the map */
    background: color-mix(in srgb, var(--c) var(--map-smoke), var(--map-foam));
  }
  .heights .lead {
    margin-right: 6px;
  }
  .key {
    position: absolute;
    left: var(--map-gap);
    bottom: var(--map-gap);
    display: flex;
    flex-wrap: wrap;
    gap: 4px 14px;
    padding: 4px 10px;
    border-radius: var(--r-map);
    background: color-mix(in srgb, var(--ground) 80%, transparent);
    font-size: 11px;
    color: var(--fg-dim);
  }
  .pinkey {
    color: var(--orange);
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
  /* while watching, the list keeps about two rows and scrolls; the waterfall has a fixed height that holds its spectrum, picture and 22 px axis */
  .watching .scroll {
    min-height: 104px;
  }
  .sidewf {
    position: relative;
    flex: none;
    height: 200px;
    overflow: hidden;
    border-top: 1px solid var(--muted);
  }
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    gap: 0 10px;
    width: calc(100% - 8px);
    margin: 0 4px 2px;
    padding: 8px 10px;
    border: 0;
    border-radius: var(--r);
    background: none;
    color: var(--fg);
    font-size: 14px;
    text-align: left;
    cursor: pointer;
  }
  .row:hover {
    background: var(--raise);
  }
  .row.drawn {
    grid-template-columns: 46px minmax(0, 1fr) auto auto;
  }
  .row .art {
    grid-row: 1 / 3;
    align-self: center;
    transition: transform 0.4s;
  }
  /* steeper than a real climb, 3 to 8°, which does not show at this size; the art's nose is at the right */
  .art.noseup {
    transform: rotate(-12deg);
  }
  .art.nosedown {
    transform: rotate(12deg);
  }
  @media (prefers-reduced-motion: reduce) {
    .row .art {
      transition: none;
    }
  }
  .row.drawn small {
    grid-column: 2 / -1;
  }
  .row.picked {
    background: var(--raise);
  }
  /* pointed at, here or on the map */
  .row.drawn.hl {
    background: color-mix(in srgb, var(--fg) 8%, var(--raise));
  }
  /* not at the height pointed at in the key */
  .row.drawn.faint {
    opacity: 0.35;
  }
  /* a picked plane or airport and its card under it are one box */
  .row.drawn.picked,
  .aircard .row.picked {
    margin-bottom: 0;
    border-radius: var(--r) var(--r) 0 0;
  }
  .row.alarm b {
    color: var(--red);
  }
  /* two lines a row that never wrap, as on Ships (#157) */
  .row b {
    font-weight: 700;
    color: var(--fg-bright);
  }
  .row b,
  .row > small {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .row .far {
    font-size: 14px;
    font-weight: 600;
    color: var(--fg);
  }
  .row .chev {
    display: grid;
    align-self: center;
    color: var(--fg-dim);
  }
  .row small {
    grid-column: 1 / -1;
    font-size: 12.5px;
  }
  .line {
    display: flex;
    gap: 13px;
    align-items: center;
    margin-top: 1px;
    font-family: var(--sans);
    font-variant-numeric: tabular-nums;
    color: var(--fg-dim);
  }
  .line span {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .line .up {
    color: var(--green);
  }
  .line .down {
    color: var(--orange);
  }
  .line .arrow {
    display: inline-grid;
  }
  .line .speed {
    margin-left: auto;
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 14px;
    align-items: center;
    font-size: 12.5px;
  }
  .foot > * {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .foot .ch .play {
    width: 28px;
    height: 28px;
    border: 1.5px solid var(--accent);
    color: var(--accent);
  }
  .foot .rec {
    width: 28px;
    height: 28px;
    border: 1.5px solid var(--red);
    color: var(--red);
  }
  .foot .rec.on {
    background: var(--red);
    color: var(--on);
  }
  .fold {
    min-height: 28px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--fg-dim);
    font: inherit;
    cursor: pointer;
  }
  .fold.on,
  .fold:hover {
    color: var(--fg);
  }
  .fold.more {
    margin-left: auto;
  }
  .r {
    font-size: 12px;
    color: var(--fg-dim);
    white-space: nowrap;
  }
  .read {
    grid-column: 1 / -1;
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin-top: 4px;
    font-size: 12.5px;
  }
  .note {
    font-style: italic;
  }
  .row pre,
  .msg pre {
    grid-column: 1 / -1;
    margin: 4px 0 0;
    font-size: 11.5px;
    color: var(--fg-dim);
    white-space: pre-wrap;
    word-break: break-word;
  }
  .card {
    display: grid;
    grid-template-columns: minmax(0, 1fr); /* auto would size to the about row's max-content and run off the panel */
    gap: 12px;
    margin: 0 4px 2px;
    padding: 4px 10px 14px;
    border-radius: 0 0 var(--r) var(--r);
    background: var(--raise);
  }
  .route {
    margin: 0;
    font-weight: 500;
  }
  .alarm {
    margin: 0;
    color: var(--red);
    font-weight: 600;
  }
  .sec {
    display: grid;
    gap: 5px;
    padding-top: 10px;
    border-top: 1px solid var(--muted);
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 2px 14px;
    margin: 0;
    font-size: 14px;
  }
  dt {
    color: var(--fg-dim);
  }
  dd {
    margin: 0;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .msg {
    display: grid;
    gap: 2px;
    width: 100%;
    padding: 8px 10px;
    border: 0;
    border-radius: var(--r);
    background: var(--raise);
    color: var(--fg);
    font-size: 13.5px;
    text-align: left;
    cursor: pointer;
  }
  .msg.on {
    outline: 1.5px solid var(--orange);
  }
  .msg b {
    font-weight: 500;
  }
  .linkish {
    justify-self: start;
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font-size: 13px;
    cursor: pointer;
  }
  .find {
    box-sizing: border-box;
    width: calc(100% - 28px);
    margin: 10px 14px;
    padding: 5px 9px;
    border: 1px solid var(--muted);
    border-radius: var(--r);
    background: var(--panel);
    color: var(--fg);
    font-size: 13px;
  }
  .day {
    margin: 8px 14px 2px;
    font-size: 12px;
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
  .empty.big b {
    color: var(--fg-bright);
    font-size: 15px;
  }
  .empty.big p {
    margin: 0;
  }
  .dim {
    color: var(--fg-dim);
  }
  .fig {
    font-family: var(--sans);
    font-variant-numeric: tabular-nums;
  }
</style>
