<script lang="ts">
  // Aircraft with a position, the planes in the middle: state lines, highways, distance rings round the listener and
  // an arrow per aircraft along its track. The map frames its planes by itself;
  // scroll, drag or the buttons make the view the user's until the fit button hands it back.
  import { untrack } from 'svelte';
  import { MAP_STEPS_KM, type MapPlane } from '../lib/adsb';
  import { mapGestures, clampView, ringKm, viewHolding, zoomView, type MapLimits, type MapView } from '../lib/mapview';
  import { PATHS } from './Icon.svelte';
  import MapGround from './MapGround.svelte';
  import { FLOOR_HALF_KM } from '../lib/seafloor';
  import MapHere from './MapHere.svelte';
  import MapRain from './MapRain.svelte';
  import MapZoom from './MapZoom.svelte';
  import { tooClose } from '../lib/rain';
  import PlaceNames from './PlaceNames.svelte';
  import { cornerBox, type Taken } from '../lib/places';
  import { Shore } from '../lib/shore.svelte';
  import { placeLabels } from '../lib/airplanes';
  import { aboveOf, isJet, LONG_PX, outlineOf } from '../lib/planeart';
  import { plumeScale, smoke, type Plume, type Run } from '../lib/plume';
  import { artOf, DECK, DECK_LONG, DECK_WIDE, hullSize } from '../lib/shipart';
  import { shipFamily, type Aboard } from '../lib/ships';
  import { terrainTile } from '../lib/api';
  import { LandHeights } from '../lib/landheight';
  import { lightAt, MINUTE_MS, PLANE_SHADOW, planeShadowPx } from '../lib/shadow';
  import { fromKm, linePaths, toKm, viewBox, type Lines, type Palette, type Site } from '../lib/terrain';

  interface Props {
    planes: MapPlane[];
    /** the place at 0, 0 km */
    centre: Site;
    /** holds every plane: the view while the user has not zoomed */
    fit: MapView;
    /** the listener, for the dot and the distance rings; null when not known or far from every plane */
    site: Site | null;
    /** your ship as Marine last heard it, in place of the dot; no other ship is drawn */
    ship?: Aboard | null;
    /** where aircraft have been, coloured by height and fading with age */
    tracks?: Record<string, Run[]>;
    selected?: string | null;
    onpick?: (icao: string) => void;
    /** the plane pointed at, here or in the list beside the map: both light it */
    hoverId?: string | null;
    onhover?: (icao: string | null) => void;
    /** only these planes stand out, the rest go faint: a height pointed at in the key */
    lit?: Set<string> | null;
    /** an airport was clicked: its card opens and the radio hears it */
    onairport?: (id: string) => void;
    /** a click on the map away from every plane */
    onclear?: () => void;
    airports?: { id: string; label: string; name: string; x: number; y: number; big: boolean; hit: boolean; busy?: boolean }[];
    /** spots a message named */
    pins?: { x: number; y: number }[];
    /** shaded terrain under it all, in these colours */
    palette?: Palette;
  }
  let { planes, centre, fit, site, ship = null, tracks = {}, selected = null, onpick, hoverId = null, onhover, lit = null, onairport, onclear, airports = [], pins = [], palette }: Props = $props();

  // arrows and labels keep their size on screen whatever the panel's
  const ARROW_PX = 10;
  const LABEL_PX = 11;
  const CHAR_PX = LABEL_PX * 0.56;
  const LINE_PX = LABEL_PX * 1.15;
  /** an airport is a plane in a disc, the sign on roads and other maps (#135); the plane is in a 24-unit box, its nose up */
  const AIRPORT_PLANE = 'M21.5 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5l-2-1.5v-5.5l8 2.5z';
  /** its disc's radius, px */
  const airportR = (a: { big: boolean }) => (a.big ? 8 : 6);
  /** the trail key lies over this much of the map's foot */
  const KEY_PX = 36;
  const SITE_PX = 4;
  // the climb arrow after a name: its size, its gap, and the letters' worth of room both take
  const WAY_PX = 10;
  const WAY_GAP_PX = 2;
  const WAY_ROOM = ' '.repeat(Math.ceil((WAY_PX + WAY_GAP_PX) / CHAR_PX));
  // the arrow stands where the drawn name ends, and letters differ in width: measured once per name, in the label's font
  const pen = document.createElement('canvas').getContext('2d')!;
  let widths = new Map<string, number>();
  function nameWidth(name: string, picked: boolean): number {
    const font = `${picked ? 700 : 500} ${LABEL_PX}px ${getComputedStyle(document.body).fontFamily}`;
    const key = font + name;
    let w = widths.get(key);
    if (w === undefined) {
      if (widths.size > 500) widths = new Map();
      pen.font = font;
      widths.set(key, (w = pen.measureText(name).width));
    }
    return w;
  }
  const wayOf = (p: MapPlane) => (p.climb && p.climb !== 'level' ? p.climb : null);
  const PICKED_SCALE = 1.6;
  // half a plane on screen, px: a drawn one is as large as its kind
  const reachPx = (p: MapPlane) => (p.icao === selected ? PICKED_SCALE : 1) * (p.look ? LONG_PX[p.look.kind] / 2 : ARROW_PX);
  // seen from above, nose up, about one unit from the middle to the nose
  const PLANE = 'M0 -1C.07 -1 .12 -.88 .12 -.72L.12 -.28 .95 .24 .95 .42 .12 .16 .1 .62 .38 .84 .38 .97 0 .86 -.38 .97 -.38 .84 -.1 .62 -.12 .16 -.95 .42 -.95 .24 -.12 -.28 -.12 -.72C-.12 -.88 -.07 -1 0 -1Z';
  let box = $state<DOMRectReadOnly | undefined>();

  // ---- zoom and pan, like a street map; null = the map frames its planes by itself ----
  const LIMITS: MapLimits = { nearestKm: 1.5, widestKm: MAP_STEPS_KM[MAP_STEPS_KM.length - 1] };
  let user = $state<MapView | null>(null);
  let aspect = $derived(box?.width && box.height ? box.width / box.height : 1);
  // a map taller than wide needs more height to hold the same width
  let view = $derived(user ?? { x: fit.x, y: fit.y, halfKm: Math.min(LIMITS.widestKm, fit.halfKm / Math.min(1, aspect)) });
  const setView = (v: MapView) => (user = v);
  /** Bring a plane into view. A map that follows its planes holds it already, and goes on following. */
  export function show(icao: string) {
    const p = user && planes.find((q) => q.icao === icao);
    if (p) setView(viewHolding(view, p, aspect, LIMITS));
  }
  let halfKm = $derived(view.halfKm);
  let halfW = $derived(halfKm * aspect);
  let kmPerPx = $derived(box?.height ? (2 * halfKm) / box.height : 1);
  let rainClose = $derived(tooClose(kmPerPx));
  let svg = $state<SVGSVGElement>();
  let dragging = $state(false);
  let hereAt = $state<ReturnType<typeof MapHere>>();
  const g = mapGestures({ view: () => view, kmPerPx: () => kmPerPx, svg: () => svg, limits: () => LIMITS, onView: setView, onDragging: (d) => (dragging = d) });
  // the click that ends a drag picks nothing
  const pick = (go: () => void) => {
    if (!g.dragged()) go();
  };
  // the rings: the widest step that fits, and half of it
  let rings = $derived.by(() => {
    const d = ringKm(halfKm);
    return [d / 2, d];
  });

  // ---- smoke behind each plane, made again only when its track, its size or the zoom step at rest changes ----
  const HOVER_SCALE = 1.3;
  /** How far behind a plane's middle its smoke begins, of its half length: under the tail. */
  const TAIL = 0.8;
  /** A trail gets its newest place late (`extendTrails`): up to this far, km, it is moved along so that it begins at the plane. */
  const CATCH_UP_KM = 1;
  const uid = $props.id();
  // made for the zoom at rest: while it moves the old shapes grow and shrink with the map
  const REST_MS = 150;
  let wanted = $derived(plumeScale(kmPerPx));
  let smokeScale = $state(untrack(() => wanted));
  let sized = false;
  $effect(() => {
    const to = wanted;
    // the first size of the map is not a zoom
    if (!sized) {
      sized = !!box?.height;
      smokeScale = to;
      return;
    }
    const t = setTimeout(() => (smokeScale = to), REST_MS);
    return () => clearTimeout(t);
  });
  let looks = $derived(new Map(planes.map((p) => [p.icao, p])));
  const smokes = new WeakMap<Run[], { key: string; plume: Plume }>();
  function smokeOf(icao: string, runs: Run[]): Plume {
    const size = icao === selected ? PICKED_SCALE : icao === hoverId ? HOVER_SCALE : 1;
    const kind = looks.get(icao)?.look?.kind;
    const key = `${smokeScale},${size},${kind}`;
    const old = smokes.get(runs);
    if (old?.key === key) return old.plume;
    const plume = smoke(runs, smokeScale, size, !!kind && isJet(kind), TAIL * (kind ? LONG_PX[kind] / 2 : ARROW_PX));
    smokes.set(runs, { key, plume });
    return plume;
  }
  function catchUp(icao: string, plume: Plume): string | undefined {
    const p = looks.get(icao);
    if (!p || !plume.fade) return undefined;
    const [dx, dy] = [p.x - plume.fade.x, p.y - plume.fade.y];
    return Math.hypot(dx, dy) < CATCH_UP_KM ? `translate(${dx} ${dy})` : undefined;
  }

  // state lines and highways ship with the app; loaded on first use, then kept
  let lines = $state.raw<Lines | null>(cachedLines);
  $effect(() => {
    if (!lines) loadLines().then((l) => (lines = l));
  });
  // lines a little past the square, since `meet` leaves the wider side of the panel showing
  // the picked plane's name first, then the nearest: what has no room goes without. Symbols, the ring distances and
  // the attribution are in the way; with `meet` the visible top right corner is half the box out from the middle
  let inWay = $derived.by((): { id: string; x: number; y: number; text: string; r?: number; fixed?: boolean }[] => {
    const order = [...planes].sort((a, b) => Number(b.icao === selected) - Number(a.icao === selected) || Math.hypot(a.x - view.x, a.y - view.y) - Math.hypot(b.x - view.x, b.y - view.y));
    const spots = airports.map((a) => ({ id: `@${a.id}`, x: a.x, y: a.y, text: a.label, r: airportR(a) + 1 }));
    const ringLabels = you ? rings.map((d) => ({ id: `#${d}`, x: you.x + d * 0.71 + 2 * kmPerPx, y: you.y - d * 0.71 - (2 + LABEL_PX) * kmPerPx, text: `${d} km`, fixed: true })) : [];
    const corner = box ? [{ id: '#attrib', x: view.x + halfW - (6 + attrib.length * 5.4) * kmPerPx, y: view.y - halfKm + 4 * kmPerPx, text: attrib, fixed: true }] : [];
    const names = order.map((p) => ({ id: p.icao, x: p.x, y: p.y, text: p.name + (wayOf(p) ? WAY_ROOM : ''), r: reachPx(p) }));
    const own = hull ? [{ id: SHIP_ID, x: hull.x, y: hull.y, text: hull.label, r: hull.reachPx }] : [];
    const picked = selected ? 1 : 0;
    return [...ringLabels, ...corner, ...spots, ...names.slice(0, picked), ...own, ...names.slice(picked)];
  });
  let labels = $derived(placeLabels(inWay, kmPerPx, CHAR_PX, LINE_PX));
  // seas, nations and islands get the room that planes, airports and their names leave
  let zoomPx = $state({ width: 0, height: 0 });
  let taken = $derived<Taken[]>([
    cornerBox([view.x - halfW, view.y - halfKm, view.x + halfW, view.y + halfKm], 'bottom', zoomPx.width, zoomPx.height, kmPerPx),
    [view.x - halfW, view.y + halfKm - KEY_PX * kmPerPx, view.x + halfW, view.y + halfKm],
    ...inWay.flatMap((i): Taken[] => {
      const wide = i.text.length * CHAR_PX * kmPerPx;
      if (i.fixed) return [[i.x, i.y, i.x + wide, i.y + LINE_PX * kmPerPx]];
      const r = (i.r ?? 0) * kmPerPx;
      const l = labels.get(i.id);
      return [[i.x - r, i.y - r, i.x + r, i.y + r], ...(l ? [[l.x, l.y - LABEL_PX * kmPerPx, l.x + wide, l.y + LABEL_PX * 0.3 * kmPerPx] as Taken] : [])];
    }),
  ]);
  // the picked plane last, so it lies over the rest
  let drawn = $derived(selected ? [...planes].sort((a, b) => Number(a.icao === selected) - Number(b.icao === selected)) : planes);
  // it is drawn again over every plane; the planes keep their order, since one moved in the page under the pointer is left and entered again
  let hovered = $derived(hoverId ? (planes.find((p) => p.icao === hoverId) ?? null) : null);
  const faint = (icao: string) => (lit ? !lit.has(icao) : !!selected && icao !== selected && icao !== hoverId);
  // these props come from one object made anew with each status; a derived number changes only when the number does,
  // so the lines are drawn again only when the map has moved
  let lat = $derived(centre.lat);
  let lon = $derived(centre.lon);
  const shore = new Shore(() => ({ lat, lon, view, halfW, kmPerPx, up: 0 }));
  let you = $derived.by(() => {
    if (!site) return null;
    const [x, y] = toKm({ lat, lon }, site.lon, site.lat);
    return { x, y };
  });
  const SHIP_ID = '#ship';
  let hull = $derived.by(() => {
    if (!ship) return null;
    const { ship: s, at, trusted, label } = ship;
    const [x, y] = toKm({ lat, lon }, at.lon, at.lat);
    const k = hullSize(s, kmPerPx);
    const turn = `rotate(${s.heading ?? s.course ?? 0}) scale(${(k.wide / DECK_WIDE) * kmPerPx} ${(k.long / DECK_LONG) * kmPerPx})`;
    return { x, y, trusted, label, turn, reachPx: Math.max(k.wide, k.long) / 2, deck: DECK[artOf(shipFamily(s.ship_type), s.length_m)] };
  });
  // when the zero point moves, the user's view stays on its place
  let was: Site | null = null;
  $effect.pre(() => {
    const now = { lat, lon };
    const old = was;
    was = now;
    if (!old || (old.lat === now.lat && old.lon === now.lon)) return;
    untrack(() => {
      if (!user) return;
      const [x, y] = toKm(now, old.lon, old.lat);
      user = clampView({ x: user.x + x, y: user.y + y, halfKm: user.halfKm }, LIMITS);
    });
  });
  // ---- shadows from the sun or the moon: the higher a plane is over the land, the farther off its shadow (#125) ----
  let minute = $state(Date.now());
  $effect(() => {
    const t = setInterval(() => (minute = Date.now()), MINUTE_MS);
    return () => clearInterval(t);
  });
  let skylight = $derived(lightAt(lat, lon, minute));
  let came = $state(0);
  const land = new LandHeights(terrainTile, () => came++);
  $effect(() => {
    if (skylight) land.want(planes.flatMap((p) => (p.ground || p.alt_ft == null ? [] : [fromKm({ lat, lon }, p.x, p.y)])));
  });
  let shadows = $derived.by(() => {
    came;
    const l = skylight;
    if (!l) return [];
    return drawn.flatMap((p) => {
      const px = p.ground ? null : planeShadowPx(p.alt_ft, l, land.feet(...fromKm({ lat, lon }, p.x, p.y)));
      if (px === null) return [];
      const far = px * (p.icao === selected ? PICKED_SCALE : 1) * kmPerPx;
      return [{ p, x: p.x + l.x * far, y: p.y + l.y * far }];
    });
  });
  /** Smoke's shadow lies as far off as its plane's, so the two meet. */
  let shadowAt = $derived(new Map(shadows.map((s) => [s.p.icao, `translate(${s.x - s.p.x} ${s.y - s.p.y})`])));
  /** how far the state lines and roads go */
  const LINES_KM = 800;
  let paths = $derived(lines ? linePaths(lines, { site: { lat, lon }, halfWKm: LINES_KM, halfHKm: LINES_KM }) : null);
  let hills = $state(false);
  let attrib = $derived(`${hills ? 'Terrain: USGS · ' : ''}Natural Earth · US Census${airports.length ? ' · OurAirports' : ''}`);
</script>

<script lang="ts" module>
  import type { Lines as L } from '../lib/terrain';
  let cachedLines: L | null = null;
  async function loadLines(): Promise<L> {
    cachedLines ??= (await import('../lib/maplines.json')).default as unknown as L;
    return cachedLines;
  }
</script>

<!-- one plane, its middle at 0, 0; `marked`: a line round its own shape, outside the dark edge (#152) -->
{#snippet craft(p: MapPlane, marked: boolean)}
  {#if p.heading !== null}
    <!-- `aboveOf` is 100 long -->
    <g transform="rotate({p.heading}) scale({(p.look ? reachPx(p) / 50 : reachPx(p)) * kmPerPx})">
      {#if marked}<path d={p.look ? outlineOf(p.look) : PLANE} class="rim" />{/if}
      {#if p.look}
        <path d={outlineOf(p.look)} class="edge" />
        {#each aboveOf(p.look) as l, i (i)}<path d={l.d} fill={l.fill} class="part" />{/each}
      {:else}
        <path d={PLANE} class="arrow" />
      {/if}
    </g>
  {:else}
    {#if marked}<circle r={ARROW_PX * 0.5 * kmPerPx} class="rim" />{/if}
    <circle r={ARROW_PX * 0.5 * kmPerPx} class="arrow" />
  {/if}
{/snippet}

<!-- the picked row's chevron also clears the pick, so the map needs no key handler -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<svg
  bind:this={svg}
  bind:contentRect={box}
  viewBox="{view.x - halfW} {view.y - halfKm} {2 * halfW} {2 * halfKm}"
  preserveAspectRatio="none"
  role="img"
  aria-label="{planes.length} aircraft on the map. Scroll to zoom, drag to move, right-click to set where you are."
  class:dragging={dragging}
  onwheel={g.onwheel}
  onpointerdown={g.onpointerdown}
  onpointermove={g.onpointermove}
  onpointerup={g.onpointerup}
  onpointercancel={g.onpointerup}
  ondblclick={g.ondblclick}
  onclick={(e) => pick(() => { if ((e.target as Element).closest('.plane')) return; if (selected && onclear) onclear(); else hereAt?.close(); })}
  oncontextmenu={(e) => { e.preventDefault(); if (!(e.target as Element).closest('.plane')) hereAt?.offer(g.kmAt(e)); }}
>
  <MapGround {lat} {lon} box={viewBox({ lat, lon }, view, halfW)} {palette} floor={halfKm >= FLOOR_HALF_KM} bind:hills>
    <MapRain {lat} {lon} box={viewBox({ lat, lon }, view, halfW)} colour={palette?.rain} close={rainClose} />
  </MapGround>
  {#if paths}
    {#if palette}<path d={paths.minor} class="road minor" />{/if}
    <path d={paths.major} class="road" />
    <path d={paths.states} class="state" />
  {/if}
  {#if box?.height}<PlaceNames {lat} {lon} {view} {kmPerPx} {taken} {shore} />{/if}
  {#if you}
    {#each rings as d (d)}
      <circle cx={you.x} cy={you.y} r={d} class="distance" />
      <text x={you.x + d * 0.71 + 2 * kmPerPx} y={you.y - d * 0.71 - 2 * kmPerPx} font-size={LABEL_PX * 0.9 * kmPerPx} class="distlabel">{d} km</text>
    {/each}
    {#if !hull?.trusted}<circle cx={you.x} cy={you.y} r={SITE_PX * kmPerPx} class="site" />{/if}
  {/if}
  <!-- under the smoke of every plane, so no trail darkens another -->
  <g class="shadows ofsmoke" style:--light={skylight?.strength}>
    {#each Object.entries(tracks) as [icao, runs] (icao)}
      {@const off = shadowAt.get(icao)}
      {#if off}
        {@const plume = smokeOf(icao, runs)}
        <g transform={off} class:dim={faint(icao)}>
          <g transform={catchUp(icao, plume)}>
            {#if plume.fade}
              <radialGradient id="{uid}-{icao}-shadow" gradientUnits="userSpaceOnUse" cx={plume.fade.x} cy={plume.fade.y} r={plume.fade.r}>
                <stop offset="0.2" /><stop offset="0.6" stop-opacity="0.45" /><stop offset="1" stop-opacity="0.12" />
              </radialGradient>
            {/if}
            {#each plume.shadow as t, k (k)}<path d={t.d} fill={plume.fade ? `url(#${uid}-${icao}-shadow)` : undefined} fill-opacity={t.opacity} />{/each}
          </g>
        </g>
      {/if}
    {/each}
  </g>
  {#each Object.entries(tracks).sort(([a], [b]) => Number(a === selected) - Number(b === selected)) as [icao, runs] (icao)}
    {@const plume = smokeOf(icao, runs)}
    <g class="smoke" class:dim={faint(icao)} transform={catchUp(icao, plume)}>
      {#if plume.fade}
        {#each plume.colors as c, k (c)}
          <radialGradient id="{uid}-{icao}-{k}" gradientUnits="userSpaceOnUse" cx={plume.fade.x} cy={plume.fade.y} r={plume.fade.r} style:--c={c}>
            <stop offset="0.2" /><stop offset="0.6" stop-opacity="0.45" /><stop offset="1" stop-opacity="0.12" />
          </radialGradient>
        {/each}
      {/if}
      {#each plume.shapes as t, k (k)}<path d={t.d} style:--c={t.color} fill={plume.fade ? `url(#${uid}-${icao}-${plume.colors.indexOf(t.color)})` : undefined} fill-opacity={t.opacity} />{/each}
    </g>
  {/each}
  {#each pins as p}
    <circle cx={p.x} cy={p.y} r={4 * kmPerPx} class="pin" />
  {/each}
  {#each airports as a (a.id)}
    {@const l = labels.get(`@${a.id}`)}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <g class="airport" class:hit={a.hit} class:busy={a.busy} class:big={a.big} class:clickable={!!onairport} onclick={(e) => { e.stopPropagation(); pick(() => onairport?.(a.id)); }}>
      <title>{a.name}{a.busy ? ': someone is talking on one of its channels' : ''}{onairport ? '. Click to hear it' : ''}</title>
      {#if a.busy}<circle cx={a.x} cy={a.y} r={(airportR(a) + 4) * kmPerPx} class="blip" />{/if}
      <g transform="translate({a.x} {a.y}) scale({airportR(a) * kmPerPx})">
        <circle r="1" class="disc" />
        <path d={AIRPORT_PLANE} transform="scale(0.0604) translate(-12 -12)" />
      </g>
      {#if l}<text x={l.x} y={l.y} font-size={LABEL_PX * 0.9 * kmPerPx}>{a.label}</text>{/if}
    </g>
  {/each}
  {#if hull}
    {@const l = labels.get(SHIP_ID)}
    <g class="ship">
      <g transform="translate({hull.x} {hull.y}) {hull.turn}" class:unsure={!hull.trusted}>
        {#each hull.deck as p, i (i)}
          {#if p.line}<path d={p.d} class="rig" style="stroke:{p.fill};stroke-width:{p.line}" />
          {:else if i === 0}<path d={p.d} class="hull" />
          {:else}<path d={p.d} fill={p.fill} />{/if}
        {/each}
      </g>
      {#if l}<text x={l.x} y={l.y} font-size={LABEL_PX * kmPerPx} class="label">{hull.label}</text>{:else}<title>{hull.label}</title>{/if}
    </g>
  {/if}
  <!-- under every plane; solid shapes made faint as one layer, so two that overlap are no darker -->
  <g class="shadows" style:--light={skylight?.strength}>
    {#each shadows as { p, x, y } (p.icao)}
      <g transform="translate({x} {y})" class:dim={faint(p.icao)}>
        {#if p.heading !== null}
          <path d={p.look ? outlineOf(p.look) : PLANE} transform="rotate({p.heading}) scale({(p.look ? reachPx(p) / 50 : reachPx(p)) * PLANE_SHADOW * kmPerPx})" />
        {:else}
          <circle r={ARROW_PX * 0.5 * PLANE_SHADOW * kmPerPx} />
        {/if}
      </g>
    {/each}
  </g>
  {#each drawn as p (p.icao)}
    {@const l = labels.get(p.icao)}
    {@const way = wayOf(p)}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <g transform="translate({p.x} {p.y})" class="plane" class:alarm={p.alarm} class:picked={p.icao === selected} class:dim={faint(p.icao)} onpointerenter={() => onhover?.(p.icao)} onpointerleave={() => onhover?.(null)} onclick={() => pick(() => onpick?.(p.icao))}>
      <!-- only for a plane whose name found no room on the map -->
      {#if !l}<title>{p.name}</title>{/if}
      {@render craft(p, p.icao === selected)}
      {#if l}<text x={l.x - p.x} y={l.y - p.y} font-size={LABEL_PX * kmPerPx} class="label">{p.name}</text>{/if}
      {#if l && way}
        <g class="way" class:down={way === 'descend'} transform="translate({l.x - p.x + (nameWidth(p.name, p.icao === selected) + WAY_GAP_PX) * kmPerPx} {l.y - p.y - WAY_PX * 0.9 * kmPerPx}) scale({(WAY_PX / 24) * kmPerPx})">
          {#each PATHS[way] as d (d)}<path {d} class="halo" />{/each}
          {#each PATHS[way] as d (d)}<path {d} />{/each}
        </g>
      {/if}
    </g>
  {/each}
  <!-- drawn again over every plane, with its line; the pointer goes through to the plane itself -->
  {#if hovered && hovered.icao !== selected}
    <g transform="translate({hovered.x} {hovered.y})" class="pointed" class:alarm={hovered.alarm}>{@render craft(hovered, true)}</g>
  {/if}
</svg>
<MapHere bind:this={hereAt} centre={{ lat, lon }} {view} {kmPerPx} {box} />
<MapZoom weather={{ close: rainClose }} {halfKm} limits={LIMITS} onZoom={(f) => setView(zoomView(view, f, LIMITS))} fit={{ on: !user, title: 'Fit every plane: the map follows them again', onFit: () => (user = null) }} bind:width={zoomPx.width} bind:height={zoomPx.height} />
<span class="attrib">{attrib}</span>

<style>
  svg {
    display: block;
    width: 100%;
    height: 100%;
    background: var(--map-water);
    cursor: grab;
    touch-action: none;
    user-select: none;
  }
  svg.dragging {
    cursor: grabbing;
  }
  /* a dark edge, so a coloured line reads on land and on water */
  /* the blue sign of roads and other maps; its white rim lifts it off the water (#135) */
  .airport {
    --mark: var(--map-airport);
    --ink: var(--map-airport-ink);
    --name: var(--blue);
  }
  .airport.busy {
    --mark: var(--green);
    --ink: var(--well);
    --name: var(--green);
  }
  .airport.hit {
    --mark: var(--yellow);
    --ink: var(--well);
    --name: var(--yellow);
  }
  .airport .disc {
    fill: var(--mark);
    stroke: var(--ink);
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
  }
  .airport path {
    fill: var(--ink);
  }
  .airport text {
    fill: var(--name);
    font-weight: 600;
    paint-order: stroke;
    stroke: var(--well);
    stroke-width: 3;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  /* someone is on one of its channels in the capture: a steady ring, no animation (CLAUDE.md, page cost) */
  .airport .blip {
    fill: none;
    stroke: var(--green);
    stroke-width: 2;
    vector-effect: non-scaling-stroke;
  }
  .pin {
    fill: var(--orange);
    stroke: var(--well);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  .road.minor {
    stroke-opacity: 0.6;
    stroke-width: 1;
  }
  .road,
  .state {
    fill: none;
    vector-effect: non-scaling-stroke;
    stroke-linejoin: round;
    stroke-linecap: round;
  }
  .road {
    stroke: var(--map-road);
    stroke-width: 1.5;
  }
  .state {
    stroke: var(--fg-bright);
    stroke-opacity: 0.45;
    stroke-width: 1.2;
    stroke-dasharray: 5 4;
  }
  .distance {
    fill: none;
    stroke: var(--fg-bright);
    stroke-opacity: 0.45;
    stroke-width: 1;
    stroke-dasharray: 3 4;
    vector-effect: non-scaling-stroke;
  }
  .distlabel {
    fill: var(--fg);
    paint-order: stroke;
    stroke: var(--well);
    stroke-width: 3;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  .site {
    fill: var(--yellow);
    stroke: var(--well);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  .hull {
    fill: var(--yellow);
    paint-order: stroke;
    stroke: var(--well);
    stroke-width: 5;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  .rig {
    fill: none;
  }
  .unsure {
    opacity: 0.55;
  }
  .ship .label {
    fill: var(--yellow);
  }
  .smoke {
    pointer-events: none;
  }
  /* the height colour, pale: how much of it is left is the theme's */
  .smoke stop {
    stop-color: color-mix(in srgb, var(--c) var(--map-smoke), var(--map-foam));
  }
  .smoke path:not([fill]) {
    fill: color-mix(in srgb, var(--c) var(--map-smoke), var(--map-foam));
  }
  .shadows {
    fill: var(--map-shadow);
    opacity: calc(var(--map-shadow-depth) * var(--light, 0));
    pointer-events: none;
  }
  /* smoke is thin: fainter than a plane's shadow */
  .shadows.ofsmoke {
    opacity: calc(var(--map-shadow-depth) * var(--light, 0) * 0.6);
  }
  .ofsmoke stop {
    stop-color: var(--map-shadow);
  }
  .plane {
    cursor: pointer;
  }
  .pointed,
  .rim {
    pointer-events: none;
  }
  .rim {
    fill: none;
    stroke: var(--fg-bright);
    stroke-width: 8;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  .arrow {
    fill: var(--fg-bright);
    stroke: var(--well);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  .alarm .arrow,
  .alarm .part {
    fill: var(--red);
  }
  .edge {
    fill: var(--well);
    stroke: var(--well);
    stroke-width: 3;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  .picked .rim {
    stroke: var(--yellow);
  }
  .picked .arrow {
    fill: var(--yellow);
  }
  .picked .label {
    font-weight: 700;
  }
  .dim {
    opacity: 0.25;
  }
  .label {
    fill: var(--fg-bright);
    paint-order: stroke;
    stroke: var(--well);
    stroke-width: 3;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  .way path {
    fill: none;
    stroke: var(--green);
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  .way.down path {
    stroke: var(--orange);
  }
  .way path.halo {
    stroke: var(--well);
    stroke-width: 4.5;
  }
  .attrib {
    position: absolute;
    right: var(--map-gap);
    top: var(--map-gap);
    padding: 3px 10px;
    border-radius: var(--r-map);
    background: color-mix(in srgb, var(--well) 60%, transparent);
    font-size: 10px;
    color: var(--fg);
    pointer-events: none;
  }
</style>
