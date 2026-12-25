<script lang="ts">
  // Repeaters around the listener. Colour answers one question, can it be heard here (green yes, blue maybe
  // digital only, red probably not); the tuned one, the one you hear, keeps its colour, twice the size, its name on a pill of its colour, and an arc joins it to you: solid while someone talks, dashed while quiet, the distance on it. Scroll zooms around the pointer, drag pans,
  // never wider than there is anything to hear; marks too close to tell apart fold into one badge that opens on a click.
  import { untrack } from 'svelte';
  import { placeLabels } from '../lib/airplanes';
  import type { Mark, MapView, RepeaterPoint } from '../lib/repeaters';
  import { APART_PX, REP_LIMITS, badgeRadius, hueOf, mapMarks, oneSite, openHalfKm, ringReach, townLabels } from '../lib/repeaters';
  import { clampView, mapGestures, zoomView, type MapLimits } from '../lib/mapview';
  import { coastPath } from '../lib/coast';
  import { type Land, loadLand } from '../lib/world';
  import MapZoom from './MapZoom.svelte';
  import { rimMarks, type RimMark, type RimPoint } from '../lib/rim';
  import { groundKey, linePaths, type Frame, type Lines, type Palette, type Site } from '../lib/terrain';

  interface Props {
    points: RepeaterPoint[];
    reachKm: number;
    tunedId: string | null;
    /** someone talks on the tuned one: its arc to you is solid, else dashed; left out, always solid */
    talking?: boolean;
    /** output frequencies with a signal on them now, and how strong */
    live: Map<number, number>;
    onTune: (hz: number) => void;
    view: MapView;
    onView: (v: MapView) => void;
    site: Site;
    palette: Palette;
    /** the repeater pointed at, here or in the list beside the map: both light it */
    hoverId?: string | null;
    onHover?: (id: string | null) => void;
    /** how far it zooms; the FM station map looks further than the repeaters' */
    limits?: MapLimits;
    /** what the marks are, in the words a tooltip uses: repeaters, stations */
    noun?: string;
    /** the tuned mark's own reach, km, where each has one (FM stations); else `reachKm` */
    reachOf?: (p: RepeaterPoint) => number;
    /** decimals of MHz in a tooltip */
    digits?: number;
    /** what an analog mark is, in a tooltip */
    modeWord?: string;
    /** stations too far for the map, as arrows on its edge (AM's night stations) */
    rim?: RimPoint[];
    /** after dark: the arrows lit; by day faint */
    rimLit?: boolean;
  }
  let { points, reachKm, tunedId, talking = true, live, onTune, view, onView, site, palette, hoverId = null, onHover, limits = REP_LIMITS, noun = 'repeaters', reachOf, digits = 4, modeWord = 'FM', rim = [], rimLit = true }: Props = $props();
  // the tuned repeater is the one you hear: it keeps its own colour (FM green, DMR blue), the arc to you says tuned
  const tone = (p: RepeaterPoint) => hueOf(p);
  // the arc bends off the straight line by this share of its length; its km word shows only on an arc this long
  const ARC_BEND = 0.22;
  const ARC_WORD_PX = 70;
  // what the edge arrows keep clear of: the attribution's width, the zoom buttons' width and height, px
  const RIM_ATTRIB_PX = 200;
  const RIM_ZOOM_PX = [48, 84];

  // the ground is drawn once for the widest view, wider than tall so a wide panel has ground to its edges
  const WIDTH_RATIO = 8 / 3;
  const DISTANCES_KM = [2, 5, 10, 25, 50, 100];
  // dots and words keep their size on screen whatever the panel's
  const DOT_PX = 5;
  const HIT_PX = 13;
  const LABEL_PX = 11;
  const TOWN_PX = 12;
  const YOU_PX = 13;
  const DIST_PX = 10;
  let box = $state<DOMRectReadOnly | undefined>();
  let halfKm = $derived(view.halfKm);
  let halfW = $derived(halfKm * (box?.width && box.height ? box.width / box.height : WIDTH_RATIO));
  let kmPerPx = $derived(box?.height ? (2 * halfKm) / box.height : 1);
  let distanceKm = $derived(DISTANCES_KM.filter((d) => d <= halfKm * 0.9).at(-1) ?? DISTANCES_KM[0]);
  let nearest = $derived(halfKm <= limits.nearestKm * 1.01);
  const level = GROUNDS[0];
  let frame = $derived<Frame>({ site: { lat: site.lat, lon: site.lon }, halfWKm: limits.widestKm * WIDTH_RATIO, halfHKm: limits.widestKm });

  // state lines and highways ship with the app; loaded on first use, then kept
  let lines = $state.raw<Lines | null>(cachedLines);
  let paths = $derived(lines ? linePaths(lines, frame) : null);
  $effect(() => {
    if (!lines) loadLines().then((l) => (lines = l));
  });

  // shaded terrain: best effort. Memory, then the disk cache, then drawn from tiles and saved; without tiles the lines draw alone
  // until there is terrain, the world's coast as the Ships map draws it
  let land = $state.raw<Land | null>(null);
  let landPath = $derived(land ? coastPath(land, frame.site, frame.halfWKm) : '');
  let ground = $state<{ url: string; frame: Frame } | null>(null);
  $effect(() => {
    const f = frame;
    const p = { ...palette };
    const key = groundKey(f, p);
    let stale = false;
    const cached = groundCache.get(key);
    const old = untrack(() => ground);
    if (cached) ground = { url: cached, frame: f };
    else if (old && (old.frame.site.lat !== f.site.lat || old.frame.site.lon !== f.site.lon)) ground = null;
    if (!cached)
      (async () => {
        let url = await api.ground(key).catch(() => null);
        if (!url) {
          loadLand().then((l) => (land = l));
          url = await drawGround(f, p, level);
          if (url) api.saveGround(key, url).catch(() => {});
        }
        if (url) groundCache.set(key, url);
        if (!stale && url) ground = { url, frame: f };
      })();
    return () => (stale = true);
  });

  // what the view leaves on screen, with a margin so a badge near the edge still forms
  let inView = $derived.by(() => {
    const m = HIT_PX * 2 * kmPerPx;
    return points.filter((p) => Math.abs(p.x - view.x) <= halfW + m && Math.abs(p.y - view.y) <= halfKm + m);
  });
  let towns = $derived(townLabels(inView, 8));
  let tuned = $derived(points.find((p) => p.id === tunedId));
  // a shared frequency: what is on the air is taken to be the nearest one, and `points` is nearest first
  let onAir = $derived.by(() => {
    const seen = new Set<number>();
    return points.filter((p) => live.has(p.hz) && !seen.has(p.hz) && seen.add(p.hz));
  });
  // the tower whose badge was opened: its repeaters fan out where they stand and the view stays put
  let fanned = $state<{ x: number; y: number } | null>(null);
  let marks = $derived(mapMarks(inView, kmPerPx, nearest, new Set([tunedId, ...onAir.map((p) => p.id)]), fanned));
  const dim = (m: Mark) => fanned !== null && !(m.from && Math.abs(m.from.x - fanned.x) < 0.05 && Math.abs(m.from.y - fanned.y) < 0.05);
  // the tuned repeater draws last, on top
  let ordered = $derived([...marks].sort((a, b) => Number(a.kind === 'one' && a.p.id === tunedId) - Number(b.kind === 'one' && b.p.id === tunedId)));
  const radius = (m: Mark) => (m.kind === 'many' ? badgeRadius(m.points.length) : m.p.id === tunedId ? APART_PX : DOT_PX);
  // rings run only on what can be seen
  let ringing = $derived(onAir.filter((p) => inView.includes(p)));
  const place = (p: RepeaterPoint) => `${p.call} · ${p.city} · ${(p.hz / 1e6).toFixed(digits)} MHz · ${Math.round(p.km)} km`;
  const onAirNote = (p: RepeaterPoint) => (onAir.includes(p) ? ` · on air, ${live.get(p.hz)!.toFixed(0)} dB above the noise` : '');
  const hearing = (p: RepeaterPoint) => (p.digital === 'DMR' ? `DMR · plays here${p.reach ? '' : ', though probably too far'}` : p.reach ? `${modeWord} · you should hear it` : `${modeWord} · probably too far`);
  const title = (p: RepeaterPoint) => `${place(p)}${onAirNote(p)} · ${hearing(p)}`;
  const badgeTitle = (ps: RepeaterPoint[]) => `${ps.length} ${noun} near ${ps[0].city} · click to open\n${ps.slice(0, 8).map((p) => `${p.call} ${(p.hz / 1e6).toFixed(3)}`).join('\n')}${ps.length > 8 ? `\n… ${ps.length - 8} more` : ''}`;

  // Words go wherever they fit without covering a mark or each other, what matters most placed first: the tuned and
  // on-air calls, then the towns, then every other mark nearest first. A badge's word is its nearest call and how many more.
  const markId = (m: Mark) => (m.kind === 'one' ? m.p.id : m.points[0].id);
  const markWord = (m: Mark) => (m.kind === 'one' ? m.p.call : `${m.points[0].call} +${m.points.length - 1}`);
  // the room a mark keeps clear: the tuned one's pill reaches past its word
  const room = (m: Mark) => (m.kind === 'one' && m.p.id === tunedId ? APART_PX + 4 : radius(m));
  // the arc from the tuned one to you (at 0,0), bent to one side, and the middle of the curve for its distance
  let arc = $derived.by(() => {
    if (!tuned) return null;
    const { x, y } = tuned;
    const len = Math.hypot(x, y);
    if (len < 1e-6) return null;
    const cx = x / 2 - y * ARC_BEND;
    const cy = y / 2 + x * ARC_BEND;
    const word = len / kmPerPx >= ARC_WORD_PX ? `${Math.round(tuned.km)} km` : null;
    return { d: `M${x} ${y} Q${cx} ${cy} 0 0`, mx: x / 4 + cx / 2, my: y / 4 + cy / 2, word };
  });
  let labels = $derived.by(() => {
    const u = kmPerPx;
    const items: Parameters<typeof placeLabels>[0] = [];
    items.push({ id: 'you', x: (DOT_PX + 4) * u, y: (4 - YOU_PX * 0.78) * u, text: 'You', fixed: true });
    if (arc?.word) items.push({ id: 'arc', x: arc.mx - (arc.word.length * DIST_PX * 0.34 + 4) * u, y: arc.my - (DIST_PX * 0.5 + 3) * u, text: `${arc.word}  `, fixed: true });
    for (const m of ordered) items.push({ id: `mark:${markId(m)}`, x: m.x, y: m.y, text: '', r: room(m) });
    const rank = (m: Mark) => (m.kind === 'many' ? 2 : m.p.id === tunedId ? 0 : onAir.includes(m.p) ? 1 : 2);
    const km = (m: Mark) => (m.kind === 'one' ? m.p.km : m.points[0].km);
    const byRank = [...ordered].sort((a, b) => rank(a) - rank(b) || km(a) - km(b));
    const word = (m: Mark) => ({ id: markId(m), x: m.x, y: m.y, text: markWord(m), r: room(m) });
    for (const m of byRank) if (rank(m) <= 1) items.push(word(m));
    // a town's name sits at the middle of its repeaters, which is usually a badge: it keeps clear of whatever is there
    for (const t of towns) items.push({ id: `town:${t.name}`, x: t.x, y: t.y, text: t.name, r: Math.max(DOT_PX, ...ordered.filter((m) => Math.hypot(m.x - t.x, m.y - t.y) < 20 * u).map(radius)) });
    for (const m of byRank) if (rank(m) > 1) items.push(word(m));
    return placeLabels(items, u, LABEL_PX * 0.62, LABEL_PX + 2);
  });

  // the far ones: an arrow on the edge toward each direction, the pill tunes the strongest there
  // the attribution's top right corner and the zoom buttons' bottom right one stay clear
  let rimShown = $derived(
    box && rim.length
      ? rimMarks(rim, view, box.width, box.height, [
          { x: box.width - RIM_ATTRIB_PX, y: 0, w: RIM_ATTRIB_PX, h: 20 },
          { x: box.width - RIM_ZOOM_PX[0], y: box.height - RIM_ZOOM_PX[1], w: RIM_ZOOM_PX[0], h: RIM_ZOOM_PX[1] },
        ])
      : [],
  );
  const rimTitle = (m: RimMark) =>
    `${m.points.map((p) => `${p.call} ${p.city} · ${Math.round(p.hz / 1e3)} kHz · ${Math.round(p.km).toLocaleString()} km`).join('\n')}\n${rimLit ? 'Comes in after dark, off the sky' : 'Comes in after dark only'} · click to tune ${m.points[0].call}`;

  function onKey(e: KeyboardEvent, go: () => void) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      go();
    }
  }

  // ---- zoom and pan, like a street map ----
  let svg = $state<SVGSVGElement>();
  let dragging = $state(false);
  const g = mapGestures({ view: () => view, kmPerPx: () => kmPerPx, svg: () => svg, limits: () => limits, onView: (v) => onView(v), onDragging: (d) => (dragging = d) });
  function pick(go: () => void) {
    if (g.dragged()) return;
    go();
  }
  // one click takes a badge apart: one tower fans out in place; towers apart close the view on it just enough, and it comes to the centre
  function open(m: Extract<Mark, { kind: 'many' }>) {
    if (oneSite(m.points)) fanned = { x: m.points[0].x, y: m.points[0].y };
    else onView(clampView({ x: m.from?.x ?? m.x, y: m.from?.y ?? m.y, halfKm: openHalfKm(m.points, kmPerPx, halfKm) }, limits));
  }
  // a click on the map itself, or Esc, folds an opened tower
  function fold(e: MouseEvent) {
    if (fanned && !g.dragged() && !(e.target as Element).closest('[role=button]')) fanned = null;
  }
  function foldKey(e: KeyboardEvent) {
    if (e.key !== 'Escape' || !fanned) return;
    fanned = null;
    e.stopImmediatePropagation();
    e.preventDefault();
  }
</script>

<script lang="ts" module>
  import * as api from '../lib/api';
  import type { Lines as L } from '../lib/terrain';
  import { GROUNDS, drawGround, groundCache } from '../lib/ground';

  let cachedLines: L | null = null;
  async function loadLines(): Promise<L> {
    cachedLines ??= (await import('../lib/maplines.json')).default as unknown as L;
    return cachedLines;
  }
</script>

<svelte:window onkeydowncapture={foldKey} />
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions (Esc folds, on the window) -->
<svg
  bind:this={svg}
  bind:contentRect={box}
  viewBox="{view.x - halfW} {view.y - halfKm} {2 * halfW} {2 * halfKm}"
  preserveAspectRatio="none"
  role="group"
  aria-label="{noun[0].toUpperCase()}{noun.slice(1)} around you. Scroll to zoom, drag to move, press one to tune it."
  class:dragging={dragging}
  onwheel={g.onwheel}
  onpointerdown={g.onpointerdown}
  onpointermove={g.onpointermove}
  onpointerup={g.onpointerup}
  onpointercancel={g.onpointerup}
  ondblclick={g.ondblclick}
  onclick={fold}
>
  {#if landPath && !ground}<path d={landPath} class="land" />{/if}
  {#if ground}
    <image href={ground.url} x={-ground.frame.halfWKm} y={-ground.frame.halfHKm} width={2 * ground.frame.halfWKm} height={2 * ground.frame.halfHKm} preserveAspectRatio="none" />
  {/if}
  {#if paths}
    <path d={paths.minor} class="road minor" />
    <path d={paths.major} class="road major" />
    <path d={paths.states} class="state" />
  {/if}
  <circle r={distanceKm} class="distance" />
  <text x={distanceKm * 0.71 + 2 * kmPerPx} y={-distanceKm * 0.71 - 2 * kmPerPx} class="distlabel" font-size={DIST_PX * kmPerPx}>{distanceKm} km</text>
  <!-- a reach ring only where it is the station's own (FM); on repeaters it was a guess, and the arc says how far -->
  {#if tuned && reachOf}
    <circle cx={tuned.x} cy={tuned.y} r={reachOf(tuned)} class="casing ring" />
    <circle cx={tuned.x} cy={tuned.y} r={reachOf(tuned)} class="cover {tone(tuned)}" />
  {/if}
  {#if tuned && arc}
    <path d={arc.d} class="casing wide" />
    <path d={arc.d} class="arc {tone(tuned)}" class:quiet={!talking} />
  {/if}
  {#each ordered as m (m.kind === 'one' ? m.p.id : m.points[0].id)}
    {#if m.kind === 'one'}
      {#if m.from}
        <line x1={m.from.x} y1={m.from.y} x2={m.x} y2={m.y} class="fan" class:dim={dim(m)} />
      {/if}
      <g role="button" tabindex="0" aria-label={title(m.p)} onclick={() => pick(() => onTune(m.p.hz))} onkeydown={(e) => onKey(e, () => onTune(m.p.hz))} class="rep {tone(m.p)}" class:dim={dim(m)} class:tuned={m.p.id === tunedId} class:hl={m.p.id === hoverId} onpointerenter={() => onHover?.(m.p.id)} onpointerleave={() => onHover?.(null)}>
        <title>{title(m.p)}</title>
        <circle cx={m.x} cy={m.y} r={Math.max(HIT_PX, radius(m) + 2) * kmPerPx} class="hit" />
        <circle cx={m.x} cy={m.y} r={radius(m) * kmPerPx} class="dot" />
      </g>
    {:else}
      {#if m.from}
        <line x1={m.from.x} y1={m.from.y} x2={m.x} y2={m.y} class="fan" class:dim={dim(m)} />
      {/if}
      <g role="button" tabindex="0" aria-label={badgeTitle(m.points)} onclick={() => pick(() => open(m))} onkeydown={(e) => onKey(e, () => open(m))} class="badge {m.hue}" class:dim={dim(m)} class:hl={hoverId !== null && m.points.some((p) => p.id === hoverId)}>
        <title>{badgeTitle(m.points)}</title>
        <circle cx={m.x} cy={m.y} r={radius(m) * kmPerPx} class="dot" />
        <text x={m.x} y={m.y} dy="0.36em" font-size={11 * kmPerPx} class="count">{m.points.length}</text>
      </g>
    {/if}
  {/each}
  {#each towns as t (t.name)}
    {@const at = labels.get(`town:${t.name}`)}
    {#if at}
      <text x={at.x} y={at.y} class="town" font-size={TOWN_PX * kmPerPx}>{t.name}</text>
    {/if}
  {/each}
  {#each ordered as m (markId(m))}
    {@const at = labels.get(markId(m))}
    {#if at}
      <text x={at.x} y={at.y} font-size={LABEL_PX * kmPerPx} class="call {m.kind === 'one' ? tone(m.p) : m.hue}" class:dim={dim(m)} class:tuned={m.kind === 'one' && m.p.id === tunedId} class:hl={m.kind === 'one' ? m.p.id === hoverId : hoverId !== null && m.points.some((p) => p.id === hoverId)}>{markWord(m)}</text>
    {/if}
  {/each}
  {#if arc?.word}
    <text x={arc.mx} y={arc.my} dy="0.36em" font-size={DIST_PX * kmPerPx} class="arckm {tone(tuned!)}">{arc.word}</text>
  {/if}
  <circle r={DOT_PX * kmPerPx} class="site" />
  <text x={(DOT_PX + 4) * kmPerPx} y={4 * kmPerPx} class="you" font-size={YOU_PX * kmPerPx}>You</text>
</svg>
<!-- on-air rings sit above the drawing as HTML: WebKit runs their transform and opacity on the compositor, while a ring inside the SVG repaints the whole map every frame -->
{#if box}
  <div class="blips" aria-hidden="true">
    {#each ringing as p (p.id)}
      <span class="blip {tone(p)}" style:left="{box.width / 2 + (p.x - view.x) / kmPerPx}px" style:top="{box.height / 2 + (p.y - view.y) / kmPerPx}px"><span class="rings" style:transform="scale({ringReach(live.get(p.hz) ?? 0)})"><i></i><i></i></span></span>
    {/each}
  </div>
{/if}
{#if rimShown.length}
  <svg class="rim" class:faint={!rimLit} width={box?.width} height={box?.height} aria-label="Stations heard after dark from too far for the map">
    {#each rimShown as m (m.id)}
      <g role="button" tabindex="0" aria-label={rimTitle(m)} class="rimmark" class:tuned={m.points.some((p) => p.id === tunedId)} onclick={() => onTune(m.points[0].hz)} onkeydown={(e) => onKey(e, () => onTune(m.points[0].hz))}>
        <title>{rimTitle(m)}</title>
        <path transform="translate({m.x} {m.y}) rotate({(m.angle * 180) / Math.PI})" d="M-6 -6 L6 0 L-6 6 L-3 0 Z" class="tip" />
        <rect x={m.box.x} y={m.box.y} width={m.box.w} height={m.box.h} rx={m.box.h / 2} class="pill" />
        <text x={m.box.x + 7} y={m.box.y + m.box.h / 2} dy="0.36em">{m.text}</text>
      </g>
    {/each}
  </svg>
{/if}
<MapZoom {halfKm} {limits} onZoom={(f) => onView(zoomView(view, f, limits))} />
<!-- outside the drawing -->
<span class="attrib">{ground ? 'Terrain: USGS · ' : ''}Natural Earth · US Census</span>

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
  .land {
    fill: var(--map-land);
    fill-rule: evenodd;
    stroke: var(--map-shore);
    stroke-width: 1.2;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  /* a dark edge, so a coloured line reads on land and on water */
  .casing {
    fill: none;
    stroke: var(--well);
    stroke-opacity: 0.5;
    stroke-width: 4;
    stroke-linecap: round;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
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
  /* a guess, and terrain decides more than distance here: thin */
  .cover {
    fill: none;
    stroke-opacity: 0.8;
    stroke-width: 1.2;
    stroke-dasharray: 2 5;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  .town {
    fill: var(--fg);
    paint-order: stroke;
    stroke: var(--well);
    stroke-width: 3;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  .green {
    color: var(--green);
  }
  .blue {
    color: var(--blue);
  }
  .red {
    color: var(--red);
  }
  .cover {
    stroke: currentColor;
  }
  .rep,
  .badge {
    cursor: pointer;
    outline: none;
  }
  .hit {
    fill: transparent;
  }
  .dot {
    fill: currentColor;
    stroke: var(--well);
    stroke-width: 2;
    vector-effect: non-scaling-stroke;
  }
  .rep:focus-visible .dot,
  .rep:hover .dot,
  .badge:focus-visible .dot,
  .badge:hover .dot {
    stroke: var(--fg-bright);
  }
  .dim {
    opacity: 0.35;
  }
  .fan {
    stroke: var(--fg-bright);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  .count {
    fill: var(--well);
    font-weight: 600;
    text-anchor: middle;
    pointer-events: none;
  }
  .call {
    fill: var(--fg);
    font-weight: 600;
    paint-order: stroke;
    stroke: var(--well);
    stroke-width: 3px;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  .call.red {
    fill: var(--fg-dim);
  }
  .casing.ring {
    stroke-width: 3;
    stroke-dasharray: 2 5;
  }
  .casing.wide {
    stroke-width: 5.5;
  }
  /* the one you hear, joined to you: solid while someone talks, dashed while quiet (a steady style, no animation) */
  .arc {
    fill: none;
    stroke: currentColor;
    stroke-width: 2.5;
    stroke-linecap: round;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  .arc.quiet {
    stroke-dasharray: 6 6;
    opacity: 0.75;
  }
  /* the distance on the arc, light words on a dark pill edged in its colour */
  .arckm {
    font-family: var(--sans);
    text-anchor: middle;
    fill: var(--fg-bright);
    paint-order: stroke;
    stroke: var(--well);
    stroke-width: 6px;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  /* its name: dark words on a pill of its own colour */
  .call.tuned {
    fill: var(--well);
    stroke: currentColor;
    stroke-width: 9px;
    stroke-linejoin: round;
  }
  .rep.hl .dot,
  .badge.hl .dot {
    stroke: var(--fg-bright);
    stroke-width: 3;
  }
  .call.hl:not(.tuned) {
    fill: var(--fg-bright);
  }
  /* a signal on the repeater's output: a steady ring around the dot, for the moments between the circles */
  .blips {
    position: absolute;
    inset: 0;
    pointer-events: none;
    overflow: hidden;
  }
  .blip {
    position: absolute;
    width: 0;
    height: 0;
  }
  /* circles leaving the repeater; they run only while it is on air, the one endless animation in the app (cost: docs/agents/performance.md) */
  .rings {
    position: absolute;
    inset: 0;
  }
  .blip i {
    position: absolute;
    left: 50%;
    top: 50%;
    box-sizing: border-box;
    width: 88px;
    height: 88px;
    margin: -44px 0 0 -44px;
    border: 3px solid currentColor;
    border-radius: 50%;
    opacity: 0;
    animation: ping 1.8s ease-out infinite;
  }
  .blip i:nth-child(2) {
    animation-delay: 0.9s;
  }
  @keyframes ping {
    from {
      transform: scale(0.14);
      opacity: 1;
    }
    to {
      transform: scale(1);
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .blip i {
      animation: none;
    }
  }
  /* far stations: arrows on the edge, lit after dark, faint by day (a steady style) */
  .rim {
    width: auto;
    height: auto;
    background: none;
    cursor: default;
    position: absolute;
    left: 0;
    top: 0;
    pointer-events: none;
    overflow: visible;
  }
  .rim.faint .rimmark {
    opacity: 0.4;
  }
  .rimmark {
    pointer-events: auto;
    cursor: pointer;
    outline: none;
    color: var(--blue);
  }
  .rimmark .tip {
    fill: currentColor;
  }
  .rimmark .pill {
    fill: var(--well);
    stroke: currentColor;
  }
  .rimmark text {
    font-size: 10.5px;
    font-weight: 600;
    fill: var(--fg);
  }
  .rimmark:hover .pill,
  .rimmark:focus-visible .pill {
    stroke-width: 2;
  }
  .rimmark.tuned .pill {
    fill: currentColor;
  }
  .rimmark.tuned text {
    fill: var(--well);
  }
  .site {
    fill: var(--yellow);
    stroke: var(--well);
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
  }
  .you {
    font-weight: 600;
    fill: var(--fg-bright);
    paint-order: stroke;
    stroke: var(--well);
    stroke-width: 3;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
</style>
