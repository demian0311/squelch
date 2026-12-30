<script lang="ts">
  // Where FT8 messages come from: each sender's square, an arc from the square to the listener, and (only while
  // hovered or kept) a card with its newest message. Arcs sit under everything; cards over everything. A globe centred on the listener
  // (orthographic) in km, so near the listener it zooms and pans like the other maps and zoomed out it is the earth
  // seen from space, wherever the listener is; framed on every station until the user moves it. A station past the
  // horizon sits on the rim in its direction (`globeAt`).
  import * as unit from '../lib/units.svelte';
  import { geoGraticule10, geoOrthographic, geoPath } from 'd3-geo';
  import { feature, mesh } from 'topojson-client';
  import type { GeometryCollection, Topology } from 'topojson-specification';
  import countries110 from 'world-atlas/countries-110m.json';
  import land110 from 'world-atlas/land-110m.json';
  import { placeLabels } from '../lib/airplanes';
  import type { Ft8Message } from '../lib/api';
  import { EARTH_KM, FAMILIES, arcPath, distanceBearing, familyColour, familyOf, ft8Time, globeAt, gridCentre, gridCorner, messagesOf, placeGrid, readMessage, type Ft8Station } from '../lib/ft8';
  import { compassLetters } from '../lib/radio';
  import { clampView, mapGestures, viewHolding, viewOf, zoomView, type MapLimits, type MapView } from '../lib/mapview';
  import { loadLakes } from '../lib/world';
  import MapZoom from './MapZoom.svelte';

  interface Props {
    stations: Ft8Station[];
    site: { lat: number; lon: number };
    /** the newest slot: older stations fade */
    newest: number;
    /** the station kept by the filter, if one is */
    picked: string | null;
    /** the square kept by the filter, if one is */
    pickedSquare?: string | null;
    onpick: (call: string | null) => void;
    onsquare?: (grid: string) => void;
    /** every message, newest first: a hovered station's tooltip shows its last few */
    messages?: Ft8Message[];
    /** calls under the pointer, here or in the list; the rest dim */
    hover?: string[] | null;
    onhover?: (calls: string[] | null) => void;
  }
  let { stations, site, newest, picked, pickedSquare = null, onpick, onsquare, messages = [], hover = null, onhover = () => {} }: Props = $props();

  const LABEL_PX = 11;
  const CHAR_PX = 6.7;
  const CARD_H_PX = 17;
  const PAD_PX = 4;
  const SITE_PX = 4;
  const RIM_PX = 5;
  // widest: the whole globe with a margin of space around it
  const LIMITS: MapLimits = { nearestKm: 150, widestKm: EARTH_KM * 1.08 };
  // the frame never closes in past this, so a single near station still shows the country around it
  const MIN_FIT_KM = 600;

  const topo = land110 as unknown as Topology<{ land: GeometryCollection }>;
  const landShape = feature(topo, topo.objects.land);
  const ctry = countries110 as unknown as Topology<{ countries: GeometryCollection }>;
  // borders between countries only; coasts come from the land
  const borderShape = mesh(ctry, ctry.objects.countries, (a, b) => a !== b);
  let projection = $derived(geoOrthographic().rotate([-site.lon, -site.lat]).scale(EARTH_KM).translate([0, 0]).clipAngle(90).precision(0.5));
  let path = $derived(geoPath(projection));
  let sphere = $derived(path({ type: 'Sphere' }) ?? '');
  let grid = $derived(path(geoGraticule10()) ?? '');
  let land = $derived(path(landShape) ?? '');
  let borders = $derived(path(borderShape) ?? '');
  let lines = $state.raw<{ states: [number, number][][] } | null>(null);
  import('../lib/maplines.json').then((m) => (lines = m.default as unknown as { states: [number, number][][] }));
  let states = $derived(lines ? (path({ type: 'MultiLineString', coordinates: lines.states }) ?? '') : '');

  // the larger lakes, whose shores the state lines leave out
  const LAKE_DEG = 1;
  let lakeShape = $state.raw<Awaited<ReturnType<typeof loadLakes>> | null>(null);
  loadLakes(LAKE_DEG).then((l) => (lakeShape = l));
  let lakes = $derived(lakeShape ? (path(lakeShape) ?? '') : '');

  const project = (p: [number, number]) => projection(p);
  let marks = $derived(
    stations.map((s) => {
      const c = gridCorner(s.grid);
      // clockwise, as d3 reads a small spherical polygon; clipped at the horizon
      const ring: [number, number][] = [[c.lon, c.lat], [c.lon, c.lat + 1], [c.lon + 2, c.lat + 1], [c.lon + 2, c.lat], [c.lon, c.lat]];
      const mid = globeAt(project, site, c.lon + 1, c.lat + 0.5);
      const read = readMessage(s.last.text);
      const colour = familyColour(familyOf(read.kind));
      return { s, mid, square: mid.far ? '' : (path({ type: 'Polygon', coordinates: [ring] }) ?? ''), km: Math.hypot(mid.x, mid.y), age: newest - s.last.slot_ms, colour, to: read.to };
    }),
  );
  let byCall = $derived(new Map(marks.map((m) => [m.s.call, m])));

  // ---- the listener's own square ----
  let myGrid = $derived(placeGrid(site.lat, site.lon, 4));
  let mySquare = $derived.by(() => {
    const c = gridCorner(myGrid);
    const ring: [number, number][] = [[c.lon, c.lat], [c.lon, c.lat + 1], [c.lon + 2, c.lat + 1], [c.lon + 2, c.lat], [c.lon, c.lat]];
    return path({ type: 'Polygon', coordinates: [ring] }) ?? '';
  });

  // ---- hover: what is lit, and who talks to whom ----
  // one or two calls: a station, or a row's sender and recipient; more: a kind from the legend
  let few = $derived(!!hover && hover.length <= 2);
  let pairs = $derived(
    few ? hover!.flatMap((c) => { const a = byCall.get(c); const b = a?.to ? byCall.get(a.to) : undefined; return a && b ? [{ a: a.mid, b: b.mid, id: c }] : []; }) : [],
  );
  let hot = $derived(hover ? new Set([...hover, ...(few ? hover.map((c) => byCall.get(c)?.to ?? '') : [])]) : null);
  // the newest slot outlined, the one before more thinly: each decode changes the picture in one step
  const slotMs = (m: { s: Ft8Station }) => (m.s.last.mode === 'ft4' ? 7_500 : 15_000);
  const fresh = (m: { s: Ft8Station; age: number }) => (m.age <= 0 ? 2 : m.age <= slotMs(m) ? 1 : 0);

  // ---- the tooltip: HTML at the pointer ----
  let tip = $state<{ what: string; x: number; y: number } | null>(null);
  // a card shows only for a station under the pointer (and its partner), the kept one, or those in the kept square
  const showsCard = (m: { s: Ft8Station }) => m.s.call === picked || m.s.grid === pickedSquare || (few && !!hot?.has(m.s.call));
  // leaving a square for its card must not drop the card in between: the hover ends a moment later
  const LEAVE_MS = 150;
  let leaving: ReturnType<typeof setTimeout> | undefined;
  const enter = (what: string, e: PointerEvent) => {
    clearTimeout(leaving);
    tip = { what, x: e.clientX, y: e.clientY };
    onhover(what === '' ? null : [what]);
  };
  const move = (e: PointerEvent) => tip && (tip = { ...tip, x: e.clientX, y: e.clientY });
  const leave = () => {
    clearTimeout(leaving);
    leaving = setTimeout(() => {
      tip = null;
      onhover(null);
    }, LEAVE_MS);
  };
  const where = (grid: string) => {
    const d = distanceBearing(site, gridCentre(grid));
    return `${unit.far(d.km)} ${compassLetters(d.deg)}`;
  };
  let farthest = $derived(marks.filter((m) => !m.s.grid.startsWith(myGrid)).reduce<(typeof marks)[number] | null>((a, b) => (!a || b.km > a.km ? b : a), null));
  const legendHover = (f: string | null) => onhover(f ? marks.filter((m) => familyOf(readMessage(m.s.last.text).kind) === f).map((m) => m.s.call) : null);

  // ---- zoom and pan; null = framed on every station ----
  let box = $state<DOMRectReadOnly | undefined>();
  let user = $state<MapView | null>(null);
  // nothing heard yet: the continent around the listener, where stations will appear
  const EMPTY_FIT_KM = 2_500;
  let fitKm = $derived(marks.length ? Math.min(LIMITS.widestKm, Math.max(MIN_FIT_KM, ...marks.map((m) => m.km * 1.15))) : EMPTY_FIT_KM);
  let view = $derived(user ?? clampView(viewOf(fitKm), LIMITS));
  let halfKm = $derived(view.halfKm);
  let aspect = $derived(box?.width && box.height ? box.width / box.height : 1);
  /** on a narrow map the card covers nearly all of it, and no move helps */
  const MOST_COVERED = 0.6;
  /** Bring a station into view. A map that follows its stations holds it already, and goes on following. `coverPx` at the right lie under the station's card. */
  export function show(call: string, coverPx = 0) {
    const m = user && byCall.get(call);
    if (m) user = viewHolding(view, m.mid, aspect, LIMITS, Math.min(MOST_COVERED, coverPx / (box?.width || 1)));
  }
  let halfW = $derived(halfKm * aspect);
  let kmPerPx = $derived(box?.height ? (2 * halfKm) / box.height : 1);
  let svg = $state<SVGSVGElement>();
  let dragging = $state(false);
  const g = mapGestures({ view: () => view, kmPerPx: () => kmPerPx, svg: () => svg, limits: () => LIMITS, onView: (v) => (user = v), onDragging: (d) => (dragging = d) });

  // the picked station first, then newest: what matters gets room first
  let order = $derived([...marks].sort((a, b) => Number(b.s.call === picked) - Number(a.s.call === picked) || a.age - b.age));
  // drawn back to front: the first placed ends on top
  let back = $derived([...order].reverse());
  let cards = $derived(
    placeLabels(
      order.filter(showsCard).map((m) => ({ id: m.s.call, x: m.mid.x, y: m.mid.y, text: m.s.last.text, r: 3 })),
      kmPerPx,
      CHAR_PX,
      CARD_H_PX,
    ),
  );
  // faded by age: the newest slot full, five minutes old a third
  const fade = (age: number) => Math.max(0.35, 1 - age / 300_000);
  // outside the filter: still there, but faint
  const OUT = 0.15;
  const kept = (m: { s: Ft8Station }) => (!picked || m.s.call === picked) && (!pickedSquare || m.s.grid === pickedSquare);
  const look = (m: { s: Ft8Station; age: number }, k = 1) =>
    hot ? (hot.has(m.s.call) ? 1 : OUT) : m.s.call === picked ? 1 : kept(m) ? fade(m.age) * k : OUT;
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<svg
  bind:this={svg}
  bind:contentRect={box}
  viewBox="{view.x - halfW} {view.y - halfKm} {2 * halfW} {2 * halfKm}"
  preserveAspectRatio="none"
  role="img"
  aria-label="{stations.length} FT8 stations on the map. Scroll to zoom, drag to move."
  class:dragging
  onwheel={g.onwheel}
  onpointerdown={g.onpointerdown}
  onpointermove={g.onpointermove}
  onpointerup={g.onpointerup}
  onpointercancel={g.onpointerup}
  ondblclick={g.ondblclick}
  onclick={(e) => {
    if (!g.dragged() && !(e.target as Element).closest('.card, .square')) onpick(null);
  }}
>
  <path d={sphere} class="sea" />
  <path d={grid} class="grid" />
  <path d={land} class="land" />
  <path d={lakes} class="lake" />
  <path d={borders} class="state" />
  <path d={states} class="state" />
  <!-- arcs under every square and card -->
  {#each back as m (m.s.call)}
    <path d={arcPath(m.mid, { x: 0, y: 0 })} class="casing" style:opacity={look(m, 0.6)} />
    <path d={arcPath(m.mid, { x: 0, y: 0 })} class="arc" class:sel={m.s.call === picked} class:hot={hot?.has(m.s.call)} style:stroke={m.colour} style:opacity={look(m, 0.6)} />
  {/each}
  {#each marks as m (m.s.call)}
    {@const sel = m.s.call === picked || m.s.grid === pickedSquare}
    {@const pick = () => (onsquare ? onsquare(m.s.grid) : onpick(m.s.call))}
    {#if m.mid.far}
      <!-- past the horizon: a dot on the rim in its direction -->
      <circle cx={m.mid.x} cy={m.mid.y} r={RIM_PX * kmPerPx} class="edge fresh{fresh(m)}" style:opacity={look(m)} />
      <circle cx={m.mid.x} cy={m.mid.y} r={RIM_PX * kmPerPx} class="square fresh{fresh(m)}" class:sel style:--c={m.colour} style:opacity={look(m)} onclick={pick} onpointerenter={(e) => enter(m.s.call, e)} onpointermove={move} onpointerleave={leave} role="presentation" />
    {:else}
      <path d={m.square} class="edge fresh{fresh(m)}" style:opacity={look(m)} />
      <path d={m.square} class="square fresh{fresh(m)}" class:sel style:--c={m.colour} style:opacity={look(m)} onclick={pick} onpointerenter={(e) => enter(m.s.call, e)} onpointermove={move} onpointerleave={leave} role="presentation" />
    {/if}
  {/each}
  <!-- the listener's own square, under the stations' cards -->
  <g class="me" onpointerenter={(e) => enter('', e)} onpointermove={move} onpointerleave={leave} role="presentation">
    <path d={mySquare} class="mysq" />
    <circle r={SITE_PX * kmPerPx} class="site" />
  </g>
  {#each pairs as p (p.id)}
    <line x1={p.a.x} y1={p.a.y} x2={p.b.x} y2={p.b.y} class="pair" />
  {/each}
  {#each back as m (m.s.call)}
    {@const l = cards.get(m.s.call)}
    {#if l}
      {@const w = m.s.last.text.length * CHAR_PX * kmPerPx}
      {@const h = CARD_H_PX * kmPerPx}
      <g class="card" class:sel={m.s.call === picked} style:--c={m.colour} style:opacity={look(m)} onclick={() => onpick(m.s.call)} onpointerenter={(e) => enter(m.s.call, e)} onpointermove={move} onpointerleave={leave} role="presentation">
        <rect x={l.x - PAD_PX * kmPerPx} y={l.y - h * 0.78} width={w + 2 * PAD_PX * kmPerPx} height={h} rx={3 * kmPerPx} />
        <text x={l.x} y={l.y - h * 0.12} font-size={LABEL_PX * kmPerPx}>{m.s.last.text}</text>
      </g>
    {/if}
  {/each}
</svg>
<div class="legend" role="group" aria-label="Colours: what each station last sent">
  {#each FAMILIES as f (f.family)}
    <span role="presentation" onpointerenter={() => legendHover(f.family)} onpointerleave={() => legendHover(null)}><i style:background={f.colour}></i>{f.words}</span>
  {/each}
</div>
{#if tip}
  {@const m = tip.what ? byCall.get(tip.what) : undefined}
  <div class="tip" style:left="{Math.min(tip.x + 14, innerWidth - 340)}px" style:top="{Math.min(tip.y + 14, innerHeight - 140)}px">
    {#if m}
      <b class="fig">{m.s.call}</b> <span class="dim">{m.s.grid} · {where(m.s.grid)}</span>
      {#each messagesOf(messages, m.s.call, 3) as said (said.slot_ms + ':' + said.hz + ':' + said.text)}
        <span class="said"><span class="dim fig">{ft8Time(said.slot_ms)}</span><span class="fig" style:color={familyColour(familyOf(readMessage(said.text).kind))}>{said.text}</span></span>
      {/each}
      {#if m.to && byCall.has(m.to)}<span class="dim">Talking to {m.to}: the dashed line</span>{/if}
    {:else if !tip.what}
      <b class="fig">{placeGrid(site.lat, site.lon, 6)} · you</b>
      <span class="dim">{stations.length} station{stations.length === 1 ? '' : 's'} heard in the last 5 minutes</span>
      {#if farthest}<span class="dim">Farthest: {farthest.s.call}, {where(farthest.s.grid)}</span>{/if}
    {/if}
  </div>
{/if}
<MapZoom {halfKm} limits={LIMITS} onZoom={(f) => (user = zoomView(view, f, LIMITS))} fit={{ on: !user, title: 'Fit every station: the map follows them again', onFit: () => (user = null) }} />

<style>
  svg {
    display: block;
    width: 100%;
    height: 100%;
    background: var(--ground);
    cursor: grab;
    touch-action: none;
    user-select: none;
  }
  svg.dragging {
    cursor: grabbing;
  }
  .sea {
    fill: var(--map-water);
    stroke: var(--muted);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  .grid {
    fill: none;
    stroke: var(--muted);
    stroke-width: 0.5;
    vector-effect: non-scaling-stroke;
    opacity: 0.35;
  }
  .land {
    fill: var(--map-land);
    stroke: var(--map-shore);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  .lake {
    fill: var(--map-water);
    fill-rule: evenodd;
    stroke: var(--map-shore);
    stroke-width: 0.6;
    vector-effect: non-scaling-stroke;
  }
  .state {
    fill: none;
    stroke: var(--map-road);
    stroke-width: 0.6;
    vector-effect: non-scaling-stroke;
    opacity: 0.6;
  }
  /* a dark edge, so a coloured line reads on land and on water */
  .casing {
    fill: none;
    stroke: var(--well);
    stroke-opacity: 0.5;
    stroke-width: 3.2;
    vector-effect: non-scaling-stroke;
  }
  .arc {
    fill: none;
    stroke: var(--fg-dim);
    stroke-width: 1.8;
    vector-effect: non-scaling-stroke;
  }
  .arc.hot {
    stroke-width: 2.4;
  }
  .arc.sel {
    stroke: var(--fg);
    stroke-width: 2;
  }
  /* under each square, wider than its outline: the green of a CQ is near the green of the land */
  .edge {
    fill: none;
    stroke: var(--well);
    stroke-width: 3.5;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  .edge.fresh2 {
    stroke-width: 6;
  }
  .edge.fresh1 {
    stroke-width: 5;
  }
  .square {
    fill: color-mix(in srgb, var(--c) 40%, var(--well));
    stroke: var(--c);
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
    cursor: pointer;
  }
  .square.sel {
    fill: color-mix(in srgb, var(--c) 80%, var(--well));
  }
  .square.fresh2 {
    stroke-width: 3;
  }
  .square.fresh1 {
    stroke-width: 2;
  }
  .mysq {
    fill: color-mix(in srgb, var(--orange) 22%, transparent);
    stroke: var(--orange);
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
  }
  .me {
    cursor: default;
  }
  .pair {
    stroke: var(--fg);
    stroke-width: 1.3;
    stroke-dasharray: 4 3;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  .legend {
    position: absolute;
    right: var(--map-gap);
    top: var(--map-gap);
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 6px;
    max-width: 60%;
  }
  .legend span {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 2px 8px;
    border-radius: var(--r-map);
    border: 1px solid var(--muted);
    background: color-mix(in srgb, var(--well) 85%, transparent);
    font-size: 12px;
    color: var(--fg-dim);
  }
  .legend i {
    width: 9px;
    height: 9px;
    border-radius: 2px;
  }
  .tip {
    position: fixed;
    z-index: 50;
    pointer-events: none;
    display: flex;
    flex-direction: column;
    gap: 2px;
    max-width: 320px;
    padding: 8px 10px;
    border-radius: var(--r);
    border: 1px solid var(--muted);
    background: var(--well);
    font-size: 13px;
  }
  .tip .said {
    display: flex;
    gap: 8px;
  }
  .dim {
    color: var(--fg-dim);
  }
  .site {
    fill: var(--orange);
    stroke: var(--well);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  .card {
    cursor: pointer;
  }
  .card rect {
    fill: var(--panel);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  .card rect {
    stroke: var(--c);
  }
  .card.sel rect {
    stroke: var(--fg);
    stroke-width: 1.5;
  }
  .card text {
    fill: var(--fg);
    font-family: var(--sans);
  }
</style>
