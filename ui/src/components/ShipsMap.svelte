<script lang="ts">
  // AIS ships on a map in km around your ship (else your site, else the ships): shoreline, piers and roads close in
  // (`lib/harbour.ts`), the world coastline farther out, a hull per ship turned to its heading and at true size once
  // that is larger than its symbol, a line to where it will be soon, rings at 5, 10 and 20 nm around your ship that name
  // themselves under the pointer. The map frames the ships by itself until the user zooms or drags.
  // The compass turns it so your ship's direction of travel is up (#107): points are turned about your ship right after
  // `toKm`, so the view, labels and gestures know nothing of it; only the ground is turned as a group.
  // Issues "Ships near you" (#81) and "Ships in port are drawn on land and in one pile" (#98).
  import { untrack } from 'svelte';
  import { feature } from 'topojson-client';
  import type { GeometryCollection, Topology } from 'topojson-specification';
  import { harbourTile, type Ship } from '../lib/api';
  import { placeLabels } from '../lib/airplanes';
  import { coastPath, ringsOf } from '../lib/coast';
  import { CLOSE_HALF_KM, DETAIL_HALF_KM, Harbours, holds, RETRY_MS, type Box, type Piece } from '../lib/harbour';
  import { NAME_PX, namesIn, placeNames, SPACED, viewStep, type Places, type Shown, type Taken } from '../lib/places';
  import { clampView, mapGestures, zoomView, type MapLimits, type MapView } from '../lib/mapview';
  import { kmBetween } from '../lib/repeaters';
  import { ports } from '../lib/ports.svelte';
  import { fromKm, toKm, type Site } from '../lib/terrain';
  import { compassLetters } from '../lib/radio';
  import * as store from '../lib/store';
  import { ahead, aheadMinutes, frameAhead, frameShips, measureFrom, nmToKm, shipFamily, shipName, shipUp, turned } from '../lib/ships';
  import { artOf, DECK, DECK_LONG, DECK_WIDE, hullFill, hullSize } from '../lib/shipart';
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
  /** a narrower map has no room for the direction beside the tiles' long credit */
  const CREDIT_BESIDE_PX = 680;
  const PICKED_SCALE = 1.35;
  const SETTLE_MS = 150;
  const RINGS_NM = [5, 10, 20];
  const LIMITS: MapLimits = { nearestKm: 0.2, widestKm: 800 };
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

  // ---- which way is up: north, or where your ship goes ----
  let courseUp = $state(store.getState('ships.courseUp', false));
  let lastUp: { mmsi: number; deg: number } | null = null;
  let shipDir = $derived.by(() => {
    if (!own || own.lat === null || own.lon === null) return null;
    const deg = shipUp(own, lastUp?.mmsi === own.mmsi ? lastUp.deg : null);
    if (deg !== null) lastUp = { mmsi: own.mmsi, deg };
    return deg;
  });
  let up = $derived(courseUp ? (shipDir ?? 0) : 0);
  let isTurned = $derived(courseUp && shipDir !== null);
  function turn() {
    courseUp = !courseUp;
    store.setState('ships.courseUp', courseUp);
  }
  /** a place in km on the map as it is turned now */
  function spot(lon2: number, lat2: number) {
    const [x, y] = toKm({ lat, lon }, lon2, lat2);
    return turned({ x, y }, up);
  }

  type Dot = { s: Ship; x: number; y: number };
  let dots = $derived.by<Dot[]>(() => {
    return placed.map((s) => ({ s, ...spot(s.lon!, s.lat!) }));
  });
  // the picked ship last, so it lies over the rest
  let drawn = $derived(picked === null ? dots : [...dots].sort((a, b) => Number(a.s.mmsi === picked) - Number(b.s.mmsi === picked)));

  // ---- zoom and pan; null = the map frames its ships by itself ----
  let aspect = $derived(box?.width && box.height ? box.width / box.height : 1);
  let ownDot = $derived(own ? dots.find((d) => d.s.mmsi === own.mmsi) : undefined);
  let user = $state<MapView | null>(null);
  let view = $derived(user ?? (isTurned && ownDot ? frameAhead(dots, aspect, LIMITS, ownDot) : frameShips(dots, aspect, LIMITS, ownDot ?? null)));
  let halfKm = $derived(view.halfKm);
  let halfW = $derived(halfKm * aspect);
  let kmPerPx = $derived(box?.height ? (2 * halfKm) / box.height : 1);
  let svg = $state<SVGSVGElement>();
  let dragging = $state(false);
  const g = mapGestures({ view: () => view, kmPerPx: () => kmPerPx, svg: () => svg, limits: () => LIMITS, onView: (v) => (user = v), onDragging: (d) => (dragging = d) });
  const pick = (go: () => void) => {
    if (!g.dragged()) go();
  };

  // when the map turns, a view with your ship in it keeps the ship where it is on screen; one of another place keeps the place
  let upWas = 0;
  $effect.pre(() => {
    const by = up - upWas;
    upWas = up;
    if (!by) return;
    untrack(() => {
      if (user && (Math.abs(user.x) > user.halfKm * aspect || Math.abs(user.y) > user.halfKm)) user = clampView({ ...turned(user, by), halfKm: user.halfKm }, LIMITS);
    });
  });

  // a ship picked in the list comes into view
  let pickedWas: number | null = null;
  $effect(() => {
    const p = picked;
    if (p === pickedWas) return;
    pickedWas = p;
    untrack(() => {
      const d = dots.find((d) => d.s.mmsi === p);
      if (d && (Math.abs(d.x - view.x) > halfW || Math.abs(d.y - view.y) > halfKm)) user = clampView({ x: d.x, y: d.y, halfKm }, LIMITS);
    });
  });

  // ---- close in: shoreline, piers and roads, from the ports downloaded in Settings, the disk or the network ----
  let viewBox = $derived.by<Box>(() => {
    const c = { lat, lon };
    // the box round the four corners: a turned view reaches farther
    const corners = [-1, 1].flatMap((i) => [-1, 1].map((j) => turned({ x: view.x + i * halfW, y: view.y + j * halfKm }, -up)));
    const xs = corners.map((p) => p.x);
    const ys = corners.map((p) => p.y);
    const [west, north] = fromKm(c, Math.min(...xs), Math.min(...ys));
    const [east, south] = fromKm(c, Math.max(...xs), Math.max(...ys));
    return { west, north, east, south };
  });
  let came = $state(0);
  const harbours = new Harbours(harbourTile, () => came++, () => ports.list);
  ports.load();
  let tries = $state(0);
  $effect(() => {
    const t = setInterval(() => tries++, RETRY_MS);
    return () => clearInterval(t);
  });
  $effect(() => {
    tries;
    const b = viewBox;
    const h = halfKm;
    // a drag or a wheel passes many views: ask for the one it stops at
    const t = setTimeout(() => harbours.want(b, h), SETTLE_MS);
    return () => clearTimeout(t);
  });
  let pieces = $derived.by<Piece[]>(() => {
    came;
    return harbours.pieces(viewBox, halfKm);
  });
  let saved = $derived(pieces.filter((p) => !p.id.includes('/')));
  let tiles = $derived(pieces.filter((p) => p.id.includes('/')));
  let middle = $derived({ lat: (viewBox.north + viewBox.south) / 2, lon: (viewBox.west + viewBox.east) / 2 });
  /** close in with nothing but the world coastline, which can be a mile out */
  let rough = $derived(placed.length > 0 && halfKm <= CLOSE_HALF_KM && !pieces.some((p) => holds(p, middle)));
  let attrib = $derived(tiles.length ? 'OpenFreeMap © OpenMapTiles Data from OpenStreetMap' : saved.length ? '© OpenStreetMap contributors' : 'Natural Earth');
  function place(p: Piece) {
    const [x, y] = toKm({ lat, lon }, p.west, p.north);
    const [x2, y2] = toKm({ lat, lon }, p.east, p.south);
    return `translate(${x} ${y}) scale(${(x2 - x) / p.units} ${(y2 - y) / p.units})`;
  }

  // ---- land farther out: Natural Earth 10 m, the finest there is; loaded on first use ----
  let landShape = $state.raw<ReturnType<typeof ringsOf> | null>(cachedLand);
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
    return coastPath(landShape, anchor, LAND_CLIP_KM);
  });
  let landAt = $derived(anchor ? toKm({ lat, lon }, anchor.lon, anchor.lat) : [0, 0]);

  // ---- names of seas, nations and islands: ships and their names have the room first ----
  let places = $state.raw<Places | null>(cachedPlaces);
  $effect(() => {
    if (!places) loadPlaces().then((p) => (places = p));
  });
  // a string, so that nothing below runs again until the view has moved a step
  let step = $derived.by(() => {
    const flat = turned(view, -up);
    const [vLon, vLat] = fromKm({ lat, lon }, flat.x, flat.y);
    return JSON.stringify(viewStep({ lat: vLat, lon: vLon, halfKm, aspect, up }));
  });
  let tall = $derived(box?.height ?? 0);
  let names = $derived.by(() => {
    if (!places || !landShape || !tall || !placed.length) return [];
    const v: Shown = JSON.parse(step);
    // close in the water is a harbour drawn from finer data, which the seas' outlines do not match
    return namesIn(places, landShape, v, (2 * v.halfKm) / tall, v.halfKm > DETAIL_HALF_KM);
  });
  let written = $derived.by(() => {
    const taken: Taken[] = [];
    for (const d of dots) {
      const r = reach(d.s) * kmPerPx;
      taken.push([d.x - r, d.y - r, d.x + r, d.y + r]);
      const l = labels.get(String(d.s.mmsi));
      if (l) taken.push([l.x, l.y - LABEL_PX * kmPerPx, l.x + shipName(d.s).length * LABEL_PX * 0.66 * kmPerPx, l.y + LABEL_PX * 0.3 * kmPerPx]);
    }
    return placeNames(names, spot, taken, [view.x - halfW, view.y - halfKm, view.x + halfW, view.y + halfKm], kmPerPx);
  });

  // ---- rings round your ship; a ring names itself under the pointer ----
  let ringAt = $state<number | null>(null);

  // the picked ship's name first, then the nearest: what has no room goes without
  let labels = $derived.by(() => {
    const order = [...dots].sort((a, b) => Number(b.s.mmsi === picked) - Number(a.s.mmsi === picked) || Number(b.s.mmsi === own?.mmsi) - Number(a.s.mmsi === own?.mmsi) || Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));
    const hulls = order.map((d) => ({ d, ...hullSpots(d) }));
    return placeLabels([...hulls.flatMap((h) => h.spots), ...hulls.map(({ d, r }) => ({ id: String(d.s.mmsi), x: d.x, y: d.y, text: shipName(d.s), r }))], kmPerPx, LABEL_PX * 0.6, LABEL_PX * 1.15);
  });
  /** half of the hull's longer side on screen, px */
  function reach(s: Ship) {
    const k = hullSize(s, kmPerPx);
    return (Math.max(k.wide, k.long) / 2) * (!k.true && s.mmsi === picked ? PICKED_SCALE : 1);
  }
  /** A long hull is in the way of labels along its length, not as a square as wide as it is long. */
  function hullSpots(d: Dot) {
    const k = hullSize(d.s, kmPerPx);
    if (!k.true) return { r: reach(d.s) + 1, spots: [] };
    const r = Math.max(4, k.wide / 2);
    const end = k.long / 2;
    const a = ((facing(d.s) - up) * Math.PI) / 180;
    const n = Math.min(12, Math.ceil(end / r));
    return { r, spots: Array.from({ length: 2 * n + 1 }, (_, i) => ((i - n) / n) * end * kmPerPx).map((t) => ({ id: '', text: '', r, x: d.x + t * Math.sin(a), y: d.y - t * Math.cos(a) })) };
  }
  const facing = (s: Ship) => s.heading ?? s.course ?? 0;
</script>

<script lang="ts" module>
  let cachedPlaces: Places | null = null;
  async function loadPlaces() {
    return (cachedPlaces ??= (await import('../lib/places.json')).default as unknown as Places);
  }
  let cachedLand: ReturnType<typeof ringsOf> | null = null;
  async function loadLand() {
    if (!cachedLand) {
      const topo = (await import('world-atlas/land-10m.json')).default as unknown as Topology<{ land: GeometryCollection }>;
      cachedLand = ringsOf(feature(topo, topo.objects.land));
    }
    return cachedLand;
  }
</script>

{#snippet ground(list: Piece[])}
  {#each list as p (p.id)}<rect width={p.units} height={p.units} transform={place(p)} class="earth" />{/each}
  <!-- the shoreline lies under the water, so only its land side shows, and is cut at the box, so the box's own edge does not -->
  {#each list as p (p.id)}
    <g transform={place(p)}><svg width={p.units} height={p.units} class="cut"><path d={p.water} class="shore" /></svg></g>
  {/each}
  {#each list as p (p.id)}
    <g transform={place(p)}>
      <path d={p.water} class="water" />
      <path d={p.road} class="road" />
      <path d={p.pier} class="pier" />
    </g>
  {/each}
{/snippet}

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
  <g transform="rotate({-up})">
    {#if landPath}<path d={landPath} transform="translate({landAt[0]} {landAt[1]})" class="land" class:rough />{/if}
    {@render ground(tiles)}
    {@render ground(saved)}
  </g>
  {#each written as n }
    <text x={n.x} y={n.y} font-size={NAME_PX[n.kind] * kmPerPx} letter-spacing={NAME_PX[n.kind] * SPACED[n.kind] * kmPerPx} class="place {n.kind}">{n.name}</text>
  {/each}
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
    {@const at = spot(site.lon, site.lat)}
    <circle cx={at.x} cy={at.y} r={3 * kmPerPx} class="site" />
  {/if}
  {#each drawn as d (d.s.mmsi)}
    {@const s = d.s}
    {@const fam = shipFamily(s.ship_type)}
    {@const isPicked = s.mmsi === picked}
    {@const isOwn = s.mmsi === own?.mmsi}
    {@const l = labels.get(String(s.mmsi))}
    {@const a = ahead(s, aheadMinutes(halfKm))}
    {@const to = a && spot(a.lon, a.lat)}
    {@const k = hullSize(s, kmPerPx)}
    {@const grow = kmPerPx * (isPicked && !k.true ? PICKED_SCALE : 1)}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <g class="ship" class:picked={isPicked} class:own={isOwn} class:dim={picked !== null && !isPicked} style="--hull:{hullFill(fam)}" onclick={() => pick(() => onPick(s.mmsi))}>
      {#if to}<line x1={d.x} y1={d.y} x2={to.x} y2={to.y} class="ahead" />{/if}
      <g transform="translate({d.x} {d.y}) rotate({facing(s) - up}) scale({(k.wide / DECK_WIDE) * grow} {(k.long / DECK_LONG) * grow})">
        {#each DECK[artOf(fam, s.length_m)] as p, i (i)}
          {#if p.line}<path d={p.d} class="rig" style="stroke:{p.fill};stroke-width:{p.line}" />
          {:else if i === 0}<path d={p.d} class="hull" />
          {:else}<path d={p.d} fill={p.fill} />{/if}
        {/each}
      </g>
      {#if isPicked}<circle cx={d.x} cy={d.y} r={Math.max(18, reach(s) + 5) * kmPerPx} class="mark" />{/if}
      {#if l}<text x={l.x} y={l.y} font-size={LABEL_PX * kmPerPx} class="label">{shipName(s)}</text>{/if}
    </g>
  {/each}
</svg>
<MapZoom {halfKm} limits={LIMITS} onZoom={(f) => (user = zoomView(view, f, LIMITS))} compass={shipDir === null ? undefined : { up, on: isTurned, title: isTurned ? 'North up' : "Your ship's direction up", onTurn: turn }} fit={{ on: !user, title: 'Fit the ships: the map follows them again', onFit: () => (user = null) }} />
<span class="attrib">{attrib}</span>
{#if isTurned}<span class="heading" class:under={tiles.length > 0 && (box?.width ?? 0) < CREDIT_BESIDE_PX}><b>{compassLetters(up)}</b> <span class="fig">{up}°</span></span>{/if}
{#if rough}<p class="note">Rough coastline: no harbour map saved here. Settings can save ports before a trip.</p>{/if}

<style>
  svg:not(.cut) {
    display: block;
    width: 100%;
    height: 100%;
    background: var(--map-water);
    cursor: grab;
    touch-action: none;
    user-select: none;
  }
  .cut {
    overflow: hidden;
  }
  svg.dragging {
    cursor: grabbing;
  }
  .land {
    fill: var(--map-land);
    fill-rule: evenodd;
    stroke: var(--map-shore);
    stroke-width: 1.2;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  /* close in without a harbour map: too coarse to trust, so it stays faint */
  .land.rough {
    fill-opacity: 0.35;
    stroke-dasharray: 3 4;
  }
  .earth {
    fill: var(--map-land);
    shape-rendering: crispEdges;
  }
  .shore {
    fill: none;
    stroke: var(--map-shore);
    stroke-width: 4;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  /* the thin stroke hides the hairline where two boxes of water meet */
  .water {
    fill: var(--map-water);
    fill-rule: evenodd;
    stroke: var(--map-water);
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
  }
  .road {
    fill: none;
    stroke: var(--map-road);
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
  }
  .pier {
    fill: var(--map-shore);
  }
  .note {
    position: absolute;
    left: 10px;
    bottom: 10px;
    margin: 0;
    padding: 2px 8px;
    border-radius: var(--r-sm);
    background: color-mix(in srgb, var(--well) 75%, transparent);
    font-size: 12px;
    color: var(--fg);
    pointer-events: none;
  }
  .place {
    text-anchor: middle;
    pointer-events: none;
    font-weight: 600;
    fill: var(--fg);
    paint-order: stroke;
    stroke: var(--well);
    stroke-width: 3;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  .place.nation {
    font-weight: 800;
    fill: var(--fg-bright);
  }
  .place.sea {
    font-style: italic;
    fill: var(--map-sea);
    stroke: none;
  }
  .ring .line {
    fill: none;
    stroke: var(--fg-bright);
    stroke-opacity: 0.45;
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
    fill: var(--fg-bright);
    paint-order: stroke;
    stroke: var(--well);
    stroke-width: 4;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  .site {
    fill: var(--yellow);
    stroke: var(--well);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  .ship {
    cursor: pointer;
  }
  .hull {
    fill: var(--hull);
    /* a thick dark edge outside the hull: a moored ship lies on the shoreline */
    paint-order: stroke;
    stroke: var(--well);
    stroke-width: 5;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  .rig {
    fill: none;
  }
  .own .hull {
    fill: var(--yellow);
  }
  .ahead {
    stroke: var(--hull);
    stroke-width: 2;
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
    font-weight: 600;
    paint-order: stroke;
    stroke: var(--well);
    stroke-width: 3;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  .own .label {
    fill: var(--yellow);
  }
  /* what is at the top of the turned map */
  .heading {
    position: absolute;
    left: 50%;
    top: 6px;
    transform: translateX(-50%);
    padding: 2px 10px;
    border-radius: var(--r-sm);
    background: color-mix(in srgb, var(--well) 75%, transparent);
    font-size: 14px;
    color: var(--yellow);
    pointer-events: none;
  }
  .heading.under {
    top: 26px;
  }
  .attrib {
    position: absolute;
    right: 6px;
    top: 4px;
    padding: 1px 6px;
    border-radius: var(--r-sm);
    background: color-mix(in srgb, var(--well) 60%, transparent);
    font-size: 10px;
    color: var(--fg);
    pointer-events: none;
  }
</style>
