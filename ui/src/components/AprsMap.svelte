<script lang="ts" module>
  import type { Lines as L } from '../lib/terrain';

  let cachedLines: L | null = null;
  async function loadLines(): Promise<L> {
    cachedLines ??= (await import('../lib/maplines.json')).default as unknown as L;
    return cachedLines;
  }
</script>

<script lang="ts">
  // Ham stations (APRS) on a map in km around you: a disc with the kind's icon, a line the way a moving one goes. The map
  // frames the stations by itself until the user zooms or drags. Issue "Ham position map" (#142).
  import type { AprsStation } from '../lib/api';
  import { placeLabels } from '../lib/airplanes';
  import { iconOf, isMoving, SORT, sortOf } from '../lib/aprs';
  import { mapGestures, viewHolding, zoomView, type MapLimits, type MapView } from '../lib/mapview';
  import { cornerBox, type Taken } from '../lib/places';
  import { tooClose } from '../lib/rain';
  import { frameShips } from '../lib/ships';
  import { fromKm, linePaths, toKm, type Box, type Lines, type Palette, type Site } from '../lib/terrain';
  import Icon from './Icon.svelte';
  import MapCredit from './MapCredit.svelte';
  import MapGround from './MapGround.svelte';
  import MapHere from './MapHere.svelte';
  import MapRain from './MapRain.svelte';
  import MapZoom from './MapZoom.svelte';
  import PlaceNames from './PlaceNames.svelte';
  import { Shore } from '../lib/shore.svelte';

  interface Props {
    stations: AprsStation[];
    site: Site | null;
    palette: Palette;
    picked: string | null;
    onPick: (name: string) => void;
    hoverId?: string | null;
    onHover?: (name: string | null) => void;
    onClear?: () => void;
  }
  let { stations, site, palette, picked, onPick, hoverId = null, onHover, onClear }: Props = $props();

  const LIMITS: MapLimits = { nearestKm: 0.5, widestKm: 800 };
  /** how far out the roads are drawn, km */
  const LINES_KM = 1500;
  const DISC_PX = 11;
  const ICON_PX = 14;
  const AHEAD_PX = 12;
  const LABEL_PX = 11;
  const CHAR_PX = LABEL_PX * 0.68;
  const CREDIT_PX = 22;
  let box = $state<DOMRectReadOnly | undefined>();

  let placed = $derived(stations.filter((s) => s.lat !== null && s.lon !== null));
  // with no location, the first station placed: a middle that moves with every packet would move the map and its lines
  let first: Site | null = null;
  let origin = $derived.by<Site>(() => {
    if (site) return site;
    if (!first && placed.length) first = { lat: placed[0].lat!, lon: placed[0].lon! };
    return first ?? { lat: 0, lon: 0 };
  });
  let lat = $derived(origin.lat);
  let lon = $derived(origin.lon);

  // state lines and highways, as on the Repeaters map
  let lines = $state.raw<Lines | null>(cachedLines);
  $effect(() => {
    if (!lines) loadLines().then((l) => (lines = l));
  });
  let paths = $derived(lines && (lat || lon) ? linePaths(lines, { site: { lat, lon }, halfWKm: LINES_KM, halfHKm: LINES_KM }) : null);
  let dots = $derived(
    placed.map((s) => {
      const [x, y] = toKm({ lat, lon }, s.lon!, s.lat!);
      return { s, x, y };
    }),
  );
  // the picked one last, so it lies over the rest
  let drawn = $derived(picked === null ? dots : [...dots].sort((a, b) => Number(a.s.name === picked) - Number(b.s.name === picked)));
  let hovered = $derived(hoverId === null ? undefined : dots.find((d) => d.s.name === hoverId));

  let aspect = $derived(box?.width && box.height ? box.width / box.height : 1);
  let user = $state<MapView | null>(null);
  let view = $derived(user ?? frameShips(dots, aspect, LIMITS, site ? { x: 0, y: 0 } : null));
  let halfKm = $derived(view.halfKm);
  let halfW = $derived(halfKm * aspect);
  let kmPerPx = $derived(box?.height ? (2 * halfKm) / box.height : 1);
  let rainClose = $derived(tooClose(kmPerPx));
  let viewBox = $derived.by<Box>(() => {
    const [west, north] = fromKm({ lat, lon }, view.x - halfW, view.y - halfKm);
    const [east, south] = fromKm({ lat, lon }, view.x + halfW, view.y + halfKm);
    return { west, north, east, south };
  });
  let svg = $state<SVGSVGElement>();
  let dragging = $state(false);
  let hereAt = $state<ReturnType<typeof MapHere>>();
  const g = mapGestures({ view: () => view, kmPerPx: () => kmPerPx, svg: () => svg, limits: () => LIMITS, onView: (v) => (user = v), onDragging: (d) => (dragging = d) });
  const pick = (go: () => void) => {
    if (!g.dragged()) go();
  };

  /** Bring a station into view, when it is not. */
  export function show(name: string) {
    const d = dots.find((d) => d.s.name === name);
    if (!d || (Math.abs(d.x - view.x) <= halfW && Math.abs(d.y - view.y) <= halfKm)) return;
    user = viewHolding(view, d, aspect, LIMITS);
  }

  const shore = new Shore(() => ({ lat, lon, view, halfW, kmPerPx, up: 0 }));
  let hills = $state(false);
  let creditPx = $state(0);
  let zoomPx = $state({ width: 0, height: 0 });
  /** the end of a moving station's line, which names keep off */
  function aheadSpot(d: { s: AprsStation; x: number; y: number }) {
    if (!isMoving(d.s) || d.s.course === null) return [];
    const a = (d.s.course * Math.PI) / 180;
    const far = (DISC_PX + AHEAD_PX / 2 + 2) * kmPerPx;
    return [{ id: '', text: '', x: d.x + Math.sin(a) * far, y: d.y - Math.cos(a) * far, r: AHEAD_PX / 2 + 2 }];
  }
  // the picked one's name first, then the nearest: what has no room goes without
  let labels = $derived.by(() => {
    const order = [...dots].sort((a, b) => Number(b.s.name === picked) - Number(a.s.name === picked) || Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));
    return placeLabels([...dots.flatMap(aheadSpot), ...order.map((d) => ({ id: d.s.name, x: d.x, y: d.y, text: d.s.name, r: DISC_PX + 4 }))], kmPerPx, CHAR_PX, LABEL_PX * 1.15);
  });
  let taken = $derived.by(() => {
    const edges: Taken = [view.x - halfW, view.y - halfKm, view.x + halfW, view.y + halfKm];
    const out: Taken[] = [cornerBox(edges, 'bottom', zoomPx.width, zoomPx.height, kmPerPx), cornerBox(edges, 'top', creditPx, CREDIT_PX, kmPerPx)];
    const r = DISC_PX * kmPerPx;
    for (const d of dots) {
      out.push([d.x - r, d.y - r, d.x + r, d.y + r]);
      const l = labels.get(d.s.name);
      if (l) out.push([l.x, l.y - LABEL_PX * kmPerPx, l.x + d.s.name.length * CHAR_PX * kmPerPx, l.y + LABEL_PX * 0.3 * kmPerPx]);
    }
    return out;
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<svg
  bind:this={svg}
  bind:contentRect={box}
  class="map"
  viewBox="{view.x - halfW} {view.y - halfKm} {2 * halfW} {2 * halfKm}"
  preserveAspectRatio="none"
  role="img"
  aria-label="{dots.length} ham stations on the map. Scroll to zoom, drag to move, right-click to set where you are."
  class:dragging
  onwheel={g.onwheel}
  onpointerdown={g.onpointerdown}
  onpointermove={g.onpointermove}
  onpointerup={g.onpointerup}
  onpointercancel={g.onpointerup}
  ondblclick={g.ondblclick}
  onclick={(e) => pick(() => { if ((e.target as Element).closest('.st')) return; if (picked !== null) onClear?.(); else hereAt?.close(); })}
  oncontextmenu={(e) => { e.preventDefault(); if (!(e.target as Element).closest('.st')) hereAt?.offer(g.kmAt(e)); }}
>
  <MapGround {lat} {lon} box={viewBox} {palette} bind:hills>
    <MapRain {lat} {lon} box={viewBox} colour={palette.rain} close={rainClose} />
  </MapGround>
  {#if paths}
    <path d={paths.minor} class="road minor" />
    <path d={paths.major} class="road major" />
    <path d={paths.states} class="state" />
  {/if}
  {#if box?.height && (site || placed.length)}<PlaceNames {lat} {lon} {view} {kmPerPx} up={0} {taken} {shore} />{/if}
  {#if site}<circle r={5 * kmPerPx} class="you"><title>You</title></circle>{/if}
  {#each drawn as d (d.s.name)}
    {@const s = d.s}
    {@const l = labels.get(s.name)}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <g class="st" class:picked={s.name === picked} class:dim={picked !== null && s.name !== picked && s.name !== hoverId} style:--dot={SORT[sortOf(s.symbol)].colour} onpointerenter={() => onHover?.(s.name)} onpointerleave={() => onHover?.(null)} onclick={() => pick(() => onPick(s.name))}>
      <g transform="translate({d.x} {d.y}) scale({kmPerPx})">
        {#if isMoving(s) && s.course !== null}<line y1={-DISC_PX} y2={-DISC_PX - AHEAD_PX} transform="rotate({s.course})" class="ahead" />{/if}
        <circle r={DISC_PX} class="disc" />
        <g transform="translate({-ICON_PX / 2} {-ICON_PX / 2})" class="icon"><Icon name={iconOf(s)} size={ICON_PX} /></g>
      </g>
      {#if l}<text x={l.x} y={l.y} font-size={LABEL_PX * kmPerPx} class="label">{s.name}</text>{/if}
    </g>
  {/each}
  {#if hovered}<circle cx={hovered.x} cy={hovered.y} r={(DISC_PX + 4) * kmPerPx} class="pointed" />{/if}
</svg>
<MapHere bind:this={hereAt} centre={{ lat, lon }} {view} {kmPerPx} {box} />
<MapZoom weather={{ close: rainClose }} {halfKm} limits={LIMITS} onZoom={(f) => (user = zoomView(view, f, LIMITS))} fit={{ on: !user, title: 'Fit the stations: the map follows them again', onFit: () => (user = null) }} bind:width={zoomPx.width} bind:height={zoomPx.height} />
<MapCredit credit={(hills ? 'Terrain: USGS · ' : '') + 'Natural Earth'} bind:width={creditPx} />

<style>
  .map {
    display: block;
    width: 100%;
    height: 100%;
    background: var(--map-water);
    cursor: grab;
    touch-action: none;
    user-select: none;
  }
  .map.dragging {
    cursor: grabbing;
  }
  .road,
  .state {
    fill: none;
    vector-effect: non-scaling-stroke;
    stroke-linejoin: round;
    stroke-linecap: round;
    pointer-events: none;
  }
  .road.minor {
    stroke: var(--map-road);
    stroke-opacity: 0.6;
    stroke-width: 1;
  }
  .road.major {
    stroke: var(--map-road);
    stroke-width: 1.8;
  }
  .state {
    stroke: var(--fg-bright);
    stroke-opacity: 0.45;
    stroke-width: 1.2;
    stroke-dasharray: 5 4;
  }
  .you {
    fill: var(--fg-bright);
    stroke: var(--well);
    stroke-width: 2;
    vector-effect: non-scaling-stroke;
  }
  .st {
    cursor: pointer;
  }
  .disc {
    fill: var(--dot);
    stroke: var(--well);
    stroke-width: 2;
    vector-effect: non-scaling-stroke;
  }
  .icon {
    color: var(--on);
    pointer-events: none;
  }
  .ahead {
    stroke: var(--dot);
    stroke-width: 3;
    vector-effect: non-scaling-stroke;
  }
  .label {
    fill: var(--fg-bright);
    font-weight: 600;
    paint-order: stroke;
    stroke: var(--well);
    stroke-width: 3;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  .picked .label {
    font-weight: 700;
  }
  .dim {
    opacity: 0.35;
  }
  .pointed {
    fill: none;
    stroke: var(--fg-bright);
    stroke-width: 2;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
</style>
