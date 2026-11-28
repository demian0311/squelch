<script lang="ts">
  // Where FT8 messages come from: each sender's square, a card with its newest message, and an arc from the square
  // to the listener. Arcs sit under everything; cards over everything. A globe centred on the listener
  // (orthographic) in km, so near the listener it zooms and pans like the other maps and zoomed out it is the earth
  // seen from space, wherever the listener is; framed on every station until the user moves it. A station past the
  // horizon sits on the rim in its direction (`globeAt`).
  import { geoGraticule10, geoOrthographic, geoPath } from 'd3-geo';
  import { feature, mesh } from 'topojson-client';
  import type { GeometryCollection, Topology } from 'topojson-specification';
  import countries110 from 'world-atlas/countries-110m.json';
  import land110 from 'world-atlas/land-110m.json';
  import { placeLabels } from '../lib/airplanes';
  import { EARTH_KM, arcPath, globeAt, gridCorner, isCq, type Ft8Station } from '../lib/ft8';
  import { clampView, mapGestures, viewOf, zoomView, type MapLimits, type MapView } from '../lib/mapview';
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
  }
  let { stations, site, newest, picked, pickedSquare = null, onpick, onsquare }: Props = $props();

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
  let lines = $state<{ states: [number, number][][] } | null>(null);
  import('../lib/maplines.json').then((m) => (lines = m.default as unknown as { states: [number, number][][] }));
  let states = $derived(lines ? (path({ type: 'MultiLineString', coordinates: lines.states }) ?? '') : '');

  const project = (p: [number, number]) => projection(p);
  let marks = $derived(
    stations.map((s) => {
      const c = gridCorner(s.grid);
      // clockwise, as d3 reads a small spherical polygon; clipped at the horizon
      const ring: [number, number][] = [[c.lon, c.lat], [c.lon, c.lat + 1], [c.lon + 2, c.lat + 1], [c.lon + 2, c.lat], [c.lon, c.lat]];
      const mid = globeAt(project, site, c.lon + 1, c.lat + 0.5);
      return { s, mid, square: mid.far ? '' : (path({ type: 'Polygon', coordinates: [ring] }) ?? ''), km: Math.hypot(mid.x, mid.y), age: newest - s.last.slot_ms };
    }),
  );

  // ---- zoom and pan; null = framed on every station ----
  let box = $state<DOMRectReadOnly | undefined>();
  let user = $state<MapView | null>(null);
  // nothing heard yet: the continent around the listener, where stations will appear
  const EMPTY_FIT_KM = 2_500;
  let fitKm = $derived(marks.length ? Math.min(LIMITS.widestKm, Math.max(MIN_FIT_KM, ...marks.map((m) => m.km * 1.15))) : EMPTY_FIT_KM);
  let view = $derived(user ?? clampView(viewOf(fitKm), LIMITS));
  let halfKm = $derived(view.halfKm);
  let halfW = $derived(halfKm * (box?.width && box.height ? box.width / box.height : 1));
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
      order.map((m) => ({ id: m.s.call, x: m.mid.x, y: m.mid.y, text: m.s.last.text, r: 3 })),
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
  const look = (m: { s: Ft8Station; age: number }, k = 1) => (m.s.call === picked ? 1 : kept(m) ? fade(m.age) * k : OUT);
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
  <path d={borders} class="state" />
  <path d={states} class="state" />
  <!-- arcs under every square and card -->
  {#each back as m (m.s.call)}
    <path d={arcPath(m.mid, { x: 0, y: 0 })} class="arc" class:cq={isCq(m.s.last.text)} class:sel={m.s.call === picked} style:opacity={look(m, 0.6)} />
  {/each}
  {#each marks as m (m.s.call)}
    {@const sel = m.s.call === picked || m.s.grid === pickedSquare}
    {@const pick = () => (onsquare ? onsquare(m.s.grid) : onpick(m.s.call))}
    {#if m.mid.far}
      <!-- past the horizon: a dot on the rim in its direction -->
      <circle cx={m.mid.x} cy={m.mid.y} r={RIM_PX * kmPerPx} class="square" class:sel style:opacity={look(m)} onclick={pick} role="presentation"><title>{m.s.grid}: over the horizon from here</title></circle>
    {:else}
      <path d={m.square} class="square" class:sel style:opacity={look(m)} onclick={pick} role="presentation" />
    {/if}
  {/each}
  <circle r={SITE_PX * kmPerPx} class="site" />
  {#each back as m (m.s.call)}
    {@const l = cards.get(m.s.call)}
    {#if l}
      {@const w = m.s.last.text.length * CHAR_PX * kmPerPx}
      {@const h = CARD_H_PX * kmPerPx}
      <g class="card" class:cq={isCq(m.s.last.text)} class:sel={m.s.call === picked} style:opacity={look(m)} onclick={() => onpick(m.s.call)} role="presentation">
        <rect x={l.x - PAD_PX * kmPerPx} y={l.y - h * 0.78} width={w + 2 * PAD_PX * kmPerPx} height={h} rx={3 * kmPerPx} />
        <text x={l.x} y={l.y - h * 0.12} font-size={LABEL_PX * kmPerPx}>{m.s.last.text}</text>
      </g>
    {/if}
  {/each}
</svg>
<MapZoom {halfKm} limits={LIMITS} onZoom={(f) => (user = zoomView(view, f, LIMITS))} fit={{ on: !user, title: 'Fit every station: the map follows them again', onFit: () => (user = null) }} />

<style>
  svg {
    display: block;
    width: 100%;
    height: 100%;
    background: var(--bg);
    cursor: grab;
    touch-action: none;
    user-select: none;
  }
  svg.dragging {
    cursor: grabbing;
  }
  .sea {
    fill: var(--bg-darker);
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
    fill: var(--bg-light);
    stroke: var(--muted);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  .state {
    fill: none;
    stroke: var(--muted);
    stroke-width: 0.6;
    vector-effect: non-scaling-stroke;
    opacity: 0.6;
  }
  .arc {
    fill: none;
    stroke: var(--fg-dim);
    stroke-width: 1.2;
    vector-effect: non-scaling-stroke;
  }
  .arc.cq {
    stroke: var(--pane);
  }
  .arc.sel {
    stroke: var(--fg);
    stroke-width: 2;
  }
  .square {
    fill: color-mix(in srgb, var(--pane) 30%, transparent);
    stroke: var(--pane);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
    cursor: pointer;
  }
  .square.sel {
    fill: color-mix(in srgb, var(--pane) 60%, transparent);
  }
  .site {
    fill: var(--yellow);
    stroke: var(--bg-darker);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  .card {
    cursor: pointer;
  }
  .card rect {
    fill: var(--bg-dark);
    stroke: var(--muted);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  .card.cq rect {
    stroke: var(--pane);
  }
  .card.sel rect {
    stroke: var(--fg);
    stroke-width: 1.5;
  }
  .card text {
    fill: var(--fg);
    font-family: var(--mono, monospace);
  }
</style>
