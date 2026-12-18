<script lang="ts">
  // AIS ships on a map in km around your ship (else your site, else the ships): land from the bundled world map,
  // a hull glyph per ship turned to its heading, a line to where it will be in 10 minutes, rings at 5, 10 and 20 nm
  // around your ship that name themselves under the pointer. The map frames the ships by itself until the user
  // zooms or drags. Mockup 2026-12-17, issue "Ships near you" (#81).
  import { geoPath, geoProjection } from 'd3-geo';
  import { feature } from 'topojson-client';
  import type { GeometryCollection, Topology } from 'topojson-specification';
  import type { Ship } from '../lib/api';
  import { placeLabels } from '../lib/airplanes';
  import { mapGestures, viewOf, zoomView, type MapLimits, type MapView } from '../lib/mapview';
  import { kmBetween } from '../lib/repeaters';
  import { toKm, type Site } from '../lib/terrain';
  import { ahead, FAMILY_COLOUR, HULL, kmToNm, measureFrom, nmToKm, shipFamily, shipName, sizeStep, SIZE_SCALE } from '../lib/ships';
  import MapZoom from './MapZoom.svelte';

  interface Props {
    ships: Ship[];
    /** the ship you are on: the map centres on it and draws rings round it */
    own: Ship | null;
    site: Site | null;
    /** MMSI of the picked ship */
    picked: number | null;
    onPick: (mmsi: number) => void;
    /** a click on the map away from every ship */
    onClear?: () => void;
  }
  let { ships, own, site, picked, onPick, onClear }: Props = $props();

  const LABEL_PX = 11;
  const PICKED_SCALE = 1.35;
  const RINGS_NM = [5, 10, 20];
  const MIN_FIT_KM = 8;
  const LIMITS: MapLimits = { nearestKm: 0.5, widestKm: 400 };
  /** land is drawn again only once the centre has moved this far from where it was projected */
  const LAND_DRIFT_KM = 25;
  const LAND_CLIP_KM = LIMITS.widestKm * 2 + LAND_DRIFT_KM * 2;
  let box = $state<DOMRectReadOnly | undefined>();

  // ---- the centre: your ship, else your site when ships are near it, else the middle of the ships ----
  let placed = $derived(ships.filter((s) => s.lat !== null && s.lon !== null));
  let siteLat = $derived(site?.lat ?? null);
  let siteLon = $derived(site?.lon ?? null);
  let meanLat = $derived(placed.length ? placed.reduce((a, s) => a + s.lat!, 0) / placed.length : 0);
  let meanLon = $derived(placed.length ? placed.reduce((a, s) => a + s.lon!, 0) / placed.length : 0);
  let from = $derived(measureFrom(placed, own, siteLat !== null && siteLon !== null ? { lat: siteLat, lon: siteLon } : null));
  let centre = $derived<Site>(from ?? { lat: meanLat, lon: meanLon });
  let lat = $derived(centre.lat);
  let lon = $derived(centre.lon);

  type Dot = { s: Ship; x: number; y: number; to: { x: number; y: number } | null };
  let dots = $derived.by<Dot[]>(() => {
    const c = { lat, lon };
    return placed.map((s) => {
      const [x, y] = toKm(c, s.lon!, s.lat!);
      const a = ahead(s);
      const [ax, ay] = a ? toKm(c, a.lon, a.lat) : [0, 0];
      return { s, x, y, to: a ? { x: ax, y: ay } : null };
    });
  });
  // the picked ship last, so it lies over the rest
  let drawn = $derived(picked === null ? dots : [...dots].sort((a, b) => Number(a.s.mmsi === picked) - Number(b.s.mmsi === picked)));

  // ---- zoom and pan; null = the map frames its ships by itself ----
  let fitKm = $derived(Math.min(LIMITS.widestKm, Math.max(MIN_FIT_KM, 1.25 * Math.max(0, ...dots.map((d) => Math.hypot(d.x, d.y))))));
  let user = $state<MapView | null>(null);
  let view = $derived(user ?? viewOf(fitKm));
  let halfKm = $derived(view.halfKm);
  let halfW = $derived(halfKm * (box?.width && box.height ? box.width / box.height : 1));
  let kmPerPx = $derived(box?.height ? (2 * halfKm) / box.height : 1);
  let svg = $state<SVGSVGElement>();
  let dragging = $state(false);
  const g = mapGestures({ view: () => view, kmPerPx: () => kmPerPx, svg: () => svg, limits: () => LIMITS, onView: (v) => (user = v), onDragging: (d) => (dragging = d) });
  const pick = (go: () => void) => {
    if (!g.dragged()) go();
  };

  // ---- land: Natural Earth 50 m, so an island like Cozumel shows; loaded on first use ----
  let landShape = $state.raw<ReturnType<typeof feature> | null>(cachedLand);
  $effect(() => {
    if (!landShape) loadLand().then((l) => (landShape = l));
  });
  let anchor = $state.raw<Site | null>(null);
  $effect(() => {
    const c = { lat, lon };
    const a = anchor;
    if (!a || kmBetween(a, c) > LAND_DRIFT_KM) anchor = c;
  });
  let landPath = $derived.by(() => {
    if (!landShape || !anchor) return '';
    const k = Math.cos((anchor.lat * Math.PI) / 180);
    // flat km projection like `toKm`: x east, y south, from the anchor
    const p = geoProjection((l, f) => [l * k, f]).rotate([-anchor.lon, 0]).scale(6371).translate([0, (anchor.lat * Math.PI) / 180 * 6371]).clipExtent([[-LAND_CLIP_KM, -LAND_CLIP_KM], [LAND_CLIP_KM, LAND_CLIP_KM]]);
    return geoPath(p).digits(1)(landShape) ?? '';
  });
  let landAt = $derived(anchor ? toKm({ lat, lon }, anchor.lon, anchor.lat) : [0, 0]);

  // ---- rings round your ship; a ring names itself under the pointer ----
  let ringAt = $state<number | null>(null);
  let ownDot = $derived(own ? dots.find((d) => d.s.mmsi === own.mmsi) : undefined);

  // the picked ship's name first, then the nearest: what has no room goes without
  let labels = $derived.by(() => {
    const order = [...dots].sort((a, b) => Number(b.s.mmsi === picked) - Number(a.s.mmsi === picked) || Number(b.s.mmsi === own?.mmsi) - Number(a.s.mmsi === own?.mmsi) || Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));
    return placeLabels(order.map((d) => ({ id: String(d.s.mmsi), x: d.x, y: d.y, text: shipName(d.s), r: 13 * SIZE_SCALE[sizeStep(d.s.length_m)] * (d.s.mmsi === picked ? PICKED_SCALE : 1) })), kmPerPx, LABEL_PX * 0.56, LABEL_PX * 1.15);
  });
  const facing = (s: Ship) => s.heading ?? s.course ?? 0;
</script>

<script lang="ts" module>
  import type { feature as F } from 'topojson-client';
  let cachedLand: ReturnType<typeof F> | null = null;
  async function loadLand() {
    if (!cachedLand) {
      const topo = (await import('world-atlas/land-50m.json')).default as unknown as Topology<{ land: GeometryCollection }>;
      cachedLand = feature(topo, topo.objects.land);
    }
    return cachedLand;
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<svg
  bind:this={svg}
  bind:contentRect={box}
  viewBox="{view.x - halfW} {view.y - halfKm} {2 * halfW} {2 * halfKm}"
  preserveAspectRatio="none"
  role="img"
  aria-label="{dots.length} ships on the map. Scroll to zoom, drag to move."
  class:dragging
  onwheel={g.onwheel}
  onpointerdown={g.onpointerdown}
  onpointermove={g.onpointermove}
  onpointerup={g.onpointerup}
  onpointercancel={g.onpointerup}
  ondblclick={g.ondblclick}
  onclick={(e) => pick(() => { if (!(e.target as Element).closest('.ship')) onClear?.(); })}
>
  {#if landPath}<path d={landPath} transform="translate({landAt[0]} {landAt[1]})" class="land" />{/if}
  {#if ownDot}
    {#each RINGS_NM as nm (nm)}
      {@const r = nmToKm(nm)}
      <g class="ring" class:on={ringAt === nm}>
        <circle cx={ownDot.x} cy={ownDot.y} {r} class="line" />
        <circle cx={ownDot.x} cy={ownDot.y} {r} class="hit" role="presentation" onpointerenter={() => (ringAt = nm)} onpointerleave={() => (ringAt = null)} />
        {#if ringAt === nm}
          <text x={ownDot.x + r * 0.71 + 3 * kmPerPx} y={ownDot.y - r * 0.71 - 3 * kmPerPx} font-size={LABEL_PX * kmPerPx}>{nm} nm</text>
        {/if}
      </g>
    {/each}
  {/if}
  {#if site && own}
    {@const [sx, sy] = toKm({ lat, lon }, site.lon, site.lat)}
    <circle cx={sx} cy={sy} r={3 * kmPerPx} class="site" />
  {/if}
  {#each drawn as d (d.s.mmsi)}
    {@const s = d.s}
    {@const fam = shipFamily(s.ship_type)}
    {@const isPicked = s.mmsi === picked}
    {@const isOwn = s.mmsi === own?.mmsi}
    {@const l = labels.get(String(s.mmsi))}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <g class="ship" class:picked={isPicked} class:own={isOwn} class:dim={picked !== null && !isPicked} style="--hull:{FAMILY_COLOUR[fam]}" onclick={() => pick(() => onPick(s.mmsi))}>
      <title>{shipName(s)}</title>
      {#if d.to}<line x1={d.x} y1={d.y} x2={d.to.x} y2={d.to.y} class="ahead" />{/if}
      <g transform="translate({d.x} {d.y}) rotate({facing(s)}) scale({kmPerPx * SIZE_SCALE[sizeStep(s.length_m)] * (isPicked ? PICKED_SCALE : 1)})">
        <path d={HULL[fam]} class="hull" class:grey={fam === 'unknown'} />
      </g>
      {#if isPicked}<circle cx={d.x} cy={d.y} r={18 * kmPerPx} class="mark" />{/if}
      {#if l}<text x={l.x} y={l.y} font-size={LABEL_PX * kmPerPx} class="label">{shipName(s)}</text>{/if}
    </g>
  {/each}
</svg>
<MapZoom {halfKm} limits={LIMITS} onZoom={(f) => (user = zoomView(view, f, LIMITS))} fit={{ on: !user, title: 'Fit every ship: the map follows them again', onFit: () => (user = null) }} />
<span class="attrib">Natural Earth</span>

<style>
  svg {
    display: block;
    width: 100%;
    height: 100%;
    background: var(--bg-darker);
    cursor: grab;
    touch-action: none;
    user-select: none;
  }
  svg.dragging {
    cursor: grabbing;
  }
  .land {
    fill: var(--bg-light);
    stroke: var(--muted);
    stroke-width: 1;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  .ring .line {
    fill: none;
    stroke: var(--accent);
    stroke-opacity: 0.35;
    stroke-width: 1;
    stroke-dasharray: 4 4;
    vector-effect: non-scaling-stroke;
  }
  .ring.on .line {
    stroke-opacity: 0.9;
  }
  /* wide and invisible: the ring is easy to point at */
  .ring .hit {
    fill: none;
    stroke: transparent;
    stroke-width: 14;
    pointer-events: stroke;
    vector-effect: non-scaling-stroke;
  }
  .ring text {
    fill: var(--accent);
    paint-order: stroke;
    stroke: var(--bg-darker);
    stroke-width: 4;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  .site {
    fill: var(--yellow);
    stroke: var(--bg-darker);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  .ship {
    cursor: pointer;
  }
  .hull {
    fill: var(--hull);
    stroke: var(--bg-darker);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  .hull.grey {
    fill: none;
    stroke: var(--hull);
    stroke-width: 1.6;
  }
  .own .hull {
    fill: var(--yellow);
  }
  .ahead {
    stroke: var(--hull);
    stroke-width: 1.2;
    vector-effect: non-scaling-stroke;
  }
  .own .ahead {
    stroke: var(--yellow);
  }
  .mark {
    fill: none;
    stroke: var(--fg-bright);
    stroke-width: 1.5;
    stroke-dasharray: 3 2;
    vector-effect: non-scaling-stroke;
  }
  .picked .label {
    font-weight: 700;
  }
  .dim {
    opacity: 0.35;
  }
  .label {
    fill: var(--fg-bright);
    paint-order: stroke;
    stroke: var(--bg-darker);
    stroke-width: 3;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  .own .label {
    fill: var(--yellow);
  }
  .attrib {
    position: absolute;
    right: 6px;
    top: 4px;
    font-size: 10px;
    color: var(--fg-dim);
    opacity: 0.7;
    pointer-events: none;
  }
</style>
