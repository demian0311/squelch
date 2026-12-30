<script lang="ts">
  // AIS ships on a map in km around your ship (else your site, else the ships): shoreline, piers and roads close in
  // (`lib/harbour.ts`), the world coastline farther out, a hull per ship turned to its heading and at true size once
  // that is larger than its symbol, a line to where it will be soon, rings at `RINGS_MI` around your ship that name
  // themselves under the pointer. The map frames the ships by itself until the user zooms or drags.
  // The compass turns it so your ship's bow is up (#107, #129): points are turned about your ship right after
  // `toKm`, so the view, labels and gestures know nothing of it; only the ground is turned as a group.
  // Issues "Ships near you" (#81) and "Ships in port are drawn on land and in one pile" (#98).
  import { untrack } from 'svelte';
  import { harbourTile, type Ship } from '../lib/api';
  import { placeLabels } from '../lib/airplanes';
  import { CLOSE_HALF_KM, DETAIL_HALF_KM, Harbours, holds, RETRY_MS, type Piece } from '../lib/harbour';
  import { etaWord, goingTo } from '../lib/going';
  import { clip, cornerBox, type Taken } from '../lib/places';
  import { Shore } from '../lib/shore.svelte';
  import { clampView, mapGestures, viewHolding, zoomView, type MapLimits, type MapView } from '../lib/mapview';
  import { ports } from '../lib/ports.svelte';
  import { fromKm, toKm, type Box, type Palette, type Site } from '../lib/terrain';
  import { compassLetters } from '../lib/radio';
  import * as store from '../lib/store';
  import { frameAhead, frameShips, KM_PER_MI, kmWord, measureFrom, milesWord, placeAge, reanchored, RINGS_MI, shipFamily, shipName, shipUp, turned } from '../lib/ships';
  import { lightAt, MINUTE_MS, shipShadow } from '../lib/shadow';
  import { artOf, DECK, DECK_LONG, DECK_WIDE, hullFill, hullSize } from '../lib/shipart';
  import { isUnderWay, wakeOf, type Wakes } from '../lib/wake';
  import MapCredit from './MapCredit.svelte';
  import MapGround from './MapGround.svelte';
  import { FLOOR_HALF_KM } from '../lib/seafloor';
  import MapHere from './MapHere.svelte';
  import MapRain from './MapRain.svelte';
  import MapZoom from './MapZoom.svelte';
  import PlaceNames from './PlaceNames.svelte';
  import { tooClose } from '../lib/rain';

  interface Props {
    ships: Ship[];
    /** where each has been, by MMSI */
    wakes: Wakes;
    /** for the age of the positions; moves in steps */
    nowMs: number;
    /** the ship you are on: the map centres on it and draws rings round it */
    own: Ship | null;
    /** the ships close to yours, km: each name says how far off */
    close: ReadonlyMap<number, number>;
    site: Site | null;
    /** your ship as the log last had it, while no ship has sent a position: the map opens there */
    logged: Ship | null;
    /** shades the hills */
    palette: Palette;
    /** MMSI of the picked ship */
    picked: number | null;
    onPick: (mmsi: number) => void;
    /** the ship pointed at, here or in the list beside the map: both light it */
    hoverId?: number | null;
    onHover?: (mmsi: number | null) => void;
    /** a click on the map away from every ship */
    onClear?: () => void;
  }
  let { ships, wakes, nowMs, own, close, site, logged, palette, picked, onPick, hoverId = null, onHover, onClear }: Props = $props();

  const LABEL_PX = 11;
  /** a letter's width: ships send capitals, which are wide */
  const CHAR_PX = LABEL_PX * 0.68;
  /** half of the direction's width and a gap: with less room than this beside the credit it goes under it */
  const HEADING_HALF_PX = 60;
  /** from the map's top to the foot of the direction, beside the credit and under it */
  const HEADING_FOOT_PX = { top: 34, under: 62 };
  /** clear space between a ship's name and a coast beside it */
  const COAST_GAP_PX = 5;
  /** the credit's height */
  const CREDIT_PX = 22;
  /** the port's name, and how far and when under it */
  const PORT_PX = 12.5;
  const PORT_LINE_PX = 14;
  /** clear space at the map's edges for a port that lies outside it, and at the top for the credit */
  const EDGE_PX = 14;
  const EDGE_TOP_PX = 40;
  const PICKED_SCALE = 1.35;
  const SETTLE_MS = 150;
  const LIMITS: MapLimits = { nearestKm: 0.2, widestKm: 800 };
  let box = $state<DOMRectReadOnly | undefined>();

  // ---- the centre: your ship, else your site when ships are near it, else the middle of the ships ----
  let placed = $derived(ships.filter((s) => s.lat !== null && s.lon !== null));
  let siteLat = $derived(site?.lat ?? null);
  let siteLon = $derived(site?.lon ?? null);
  let meanLat = $derived(placed.length ? placed.reduce((a, s) => a + s.lat!, 0) / placed.length : 0);
  let meanLon = $derived(placed.length ? placed.reduce((a, s) => a + s.lon!, 0) / placed.length : 0);
  let opensAt = $derived(!placed.length && logged?.lat != null && logged.lon !== null ? { lat: logged.lat, lon: logged.lon } : null);
  let from = $derived(opensAt ?? measureFrom(placed, own, siteLat !== null && siteLon !== null ? { lat: siteLat, lon: siteLon } : null));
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

  // it is drawn again over every ship; the ships keep their order, since one moved in the page under the pointer is left and entered again
  let hovered = $derived(hoverId === null ? undefined : dots.find((d) => d.s.mmsi === hoverId));

  // ---- zoom and pan; null = the map frames its ships by itself ----
  let aspect = $derived(box?.width && box.height ? box.width / box.height : 1);
  let ownDot = $derived(own ? dots.find((d) => d.s.mmsi === own.mmsi) : undefined);
  let user = $state<MapView | null>(null);
  // an old position of your ship: the circle it can be in by now fits the view
  let ownRound = $derived.by(() => {
    const s = opensAt ? logged : own;
    const a = s && placeAge(s, nowMs);
    return a?.old ? a.driftKm : 0;
  });
  let view = $derived(user ?? (isTurned && ownDot ? frameAhead(dots, aspect, LIMITS, ownDot, ownRound) : opensAt ? frameShips([{ x: 0, y: 0 }], aspect, LIMITS, { x: 0, y: 0 }, ownRound) : frameShips(dots, aspect, LIMITS, ownDot ?? null, ownRound)));
  let halfKm = $derived(view.halfKm);
  let halfW = $derived(halfKm * aspect);
  let kmPerPx = $derived(box?.height ? (2 * halfKm) / box.height : 1);
  let rainClose = $derived(tooClose(kmPerPx));
  let svg = $state<SVGSVGElement>();
  let dragging = $state(false);
  let hereAt = $state<ReturnType<typeof MapHere>>();
  const g = mapGestures({ view: () => view, kmPerPx: () => kmPerPx, svg: () => svg, limits: () => LIMITS, onView: (v) => (user = v), onDragging: (d) => (dragging = d) });
  const pick = (go: () => void) => {
    if (!g.dragged()) go();
  };

  // The view is in km from the origin. While that is one ship the view goes along with it, and when the map turns, a view
  // with your ship in it keeps the ship where it is on screen; one of another place keeps the place. When the origin becomes
  // something else ("My ship", "I'm on land", another guess), the view keeps its ground (#139).
  let origin = $derived(from || placed.length ? { ship: ownDot?.s.mmsi ?? null, lat, lon, up } : null);
  let originWas: typeof origin = null;
  $effect.pre(() => {
    const now = origin;
    // no ship and no site: the last origin still holds for the view
    if (!now) return;
    const was = originWas;
    originWas = now;
    if (!was) return;
    untrack(() => {
      if (now.ship === null || now.ship !== was.ship) {
        const own = [now, was].filter((o) => o.ship !== null);
        const to = (v: MapView) => clampView(reanchored(v, was, now, aspect, own), LIMITS);
        g.rebase(to);
        if (user) user = to(user);
        return;
      }
      const by = now.up - was.up;
      if (by && user && (Math.abs(user.x) > user.halfKm * aspect || Math.abs(user.y) > user.halfKm)) user = clampView({ ...turned(user, by), halfKm: user.halfKm }, LIMITS);
    });
  });

  /** Bring a ship into view. A map that frames its ships by itself goes on doing so when it holds this one. */
  export function show(mmsi: number) {
    const d = dots.find((d) => d.s.mmsi === mmsi);
    if (!d || (!user && Math.abs(d.x - view.x) <= halfW && Math.abs(d.y - view.y) <= halfKm)) return;
    user = viewHolding(view, d, aspect, LIMITS);
  }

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
  let hills = $state(false);
  let picture = $state.raw<{ url: string; x: number; y: number; w: number; h: number } | null>(null);
  let detailed = $derived(tiles.length + saved.length > 0);
  let attrib = $derived((hills && (detailed || halfKm > DETAIL_HALF_KM) ? 'Terrain: USGS · ' : '') + (tiles.length ? 'OpenFreeMap © OpenMapTiles Data from OpenStreetMap' : saved.length ? '© OpenStreetMap contributors' : 'Natural Earth'));
  let creditPx = $state(0);
  let isHeadingUnder = $derived((box?.width ?? 0) / 2 < creditPx + HEADING_HALF_PX);
  // the note's own button: it saves the ports where the map lacks one
  let saving = $state<'' | 'busy' | 'failed'>('');
  async function savePorts() {
    saving = 'busy';
    saving = await ports.get().then(() => '' as const, () => 'failed' as const);
  }
  function place(p: Piece) {
    const [x, y] = toKm({ lat, lon }, p.west, p.north);
    const [x2, y2] = toKm({ lat, lon }, p.east, p.south);
    return `translate(${x} ${y}) scale(${(x2 - x) / p.units} ${(y2 - y) / p.units})`;
  }

  /** where the hills lie in a piece's own units */
  function hillsIn(p: Piece, h: { x: number; y: number; w: number; h: number }) {
    const [x, y] = toKm({ lat, lon }, p.west, p.north);
    const [x2, y2] = toKm({ lat, lon }, p.east, p.south);
    const [kx, ky] = [p.units / (x2 - x), p.units / (y2 - y)];
    return { x: (h.x - x) * kx, y: (h.y - y) * ky, width: h.w * kx, height: h.h * ky };
  }

  // ---- names of seas, nations and islands: ships and their names have the room first ----
  let zoomPx = $state({ width: 0, height: 0 });
  let taken = $derived.by(() => {
    const edges: Taken = [view.x - halfW, view.y - halfKm, view.x + halfW, view.y + halfKm];
    const out: Taken[] = [cornerBox(edges, 'bottom', zoomPx.width, zoomPx.height, kmPerPx), cornerBox(edges, 'top', creditPx, CREDIT_PX, kmPerPx)];
    if (isTurned) {
      const [half, foot] = [HEADING_HALF_PX * kmPerPx, (isHeadingUnder ? HEADING_FOOT_PX.under : HEADING_FOOT_PX.top) * kmPerPx];
      out.push([view.x - half, edges[1], view.x + half, edges[1] + foot]);
    }
    for (const g of goings) out.push(g.box);
    for (const d of dots) {
      const r = reach(d.s) * kmPerPx;
      out.push([d.x - r, d.y - r, d.x + r, d.y + r]);
      const l = labels.get(String(d.s.mmsi));
      if (l) out.push([l.x, l.y - LABEL_PX * kmPerPx, l.x + labelText(d.s).length * CHAR_PX * kmPerPx, l.y + LABEL_PX * 0.3 * kmPerPx]);
    }
    return out;
  });

  // ---- how sure a place is: a label says how long ago an old position was; the hull fades once the ship may have left it ----
  const isUnsure = (s: Ship) => placeAge(s, nowMs)?.unsure ?? false;
  function labelText(s: Ship) {
    const a = placeAge(s, nowMs);
    if (a?.old) return `${shipName(s)} · ${a.ago}`;
    const km = close.get(s.mmsi);
    return km === undefined ? shipName(s) : `${shipName(s)} · ${milesWord(km)}`;
  }
  /** Where your ship and the picked one can be by now, once that is more than the drawing covers. */
  let spreads = $derived(
    dots.flatMap((d) => {
      if (d.s.mmsi !== own?.mmsi && d.s.mmsi !== picked) return [];
      const r = placeAge(d.s, nowMs)?.driftKm ?? 0;
      return r > reach(d.s) * kmPerPx ? [{ mmsi: d.s.mmsi, x: d.x, y: d.y, r, fam: shipFamily(d.s.ship_type) }] : [];
    }),
  );

  // ---- rings round your ship; a ring names itself under the pointer. None once your ship can have left the place they are round ----
  let ringAt = $state<number | null>(null);
  let ringed = $derived(ownRound === 0);
  $effect(() => {
    // a ring taken away under the pointer gets no pointerleave
    if (!ringed) ringAt = null;
  });

  const shore = new Shore(() => ({ lat, lon, view, halfW, kmPerPx, up }));
  // close in the shore is drawn from finer data than this coast, and a name would dodge what is not there
  let coast = $derived.by(() => {
    if (halfKm <= DETAIL_HALF_KM) return undefined;
    const { crossed } = shore;
    const wide = COAST_GAP_PX * kmPerPx;
    return (b: Taken) => crossed([b[0] - wide, b[1], b[2] + wide, b[3]]);
  });
  // ---- where the picked ship and the one pointed at are going: a line to the port, or to the map's edge (#149) ----
  let goings = $derived.by(() => {
    const out = [];
    for (const mmsi of new Set([picked, hoverId])) {
      const d = mmsi === null ? undefined : dots.find((d) => d.s.mmsi === mmsi);
      const to = d && goingTo(d.s, nowMs);
      if (!d || !to) continue;
      // the shorter way round the date line
      const lon2 = to.port.lon + 360 * Math.round((d.s.lon! - to.port.lon) / 360);
      const p = spot(lon2, to.port.lat);
      const [dx, dy] = [p.x - d.x, p.y - d.y];
      const long = Math.hypot(dx, dy);
      const from = (reach(d.s) + 8) * kmPerPx;
      const e = EDGE_PX * kmPerPx;
      const inside: Taken = [view.x - halfW + e, view.y - halfKm + EDGE_TOP_PX * kmPerPx, view.x + halfW - e, view.y + halfKm - e];
      const part = clip([d.x, d.y, p.x, p.y], inside);
      // the port is under the ship's mark, or the line does not cross what is on screen
      if (!part || part[1] * long <= from) continue;
      const on = part[1] === 1;
      const start = Math.max(part[0], from / long);
      const end = { x: d.x + dx * part[1], y: d.y + dy * part[1] };
      const more = [milesWord(to.km), to.eta === null ? null : etaWord(to.eta, nowMs)].filter(Boolean).join(' · ');
      // beside its end on the side away from the line, unless that is off the map
      const wide = Math.max(to.port.name.length * PORT_PX * 0.6, more.length * LABEL_PX * 0.6) * kmPerPx;
      const gap = 10 * kmPerPx;
      const left = dx < 0 ? end.x - gap - wide >= inside[0] : end.x + gap + wide > inside[2];
      const x = left ? end.x - gap : end.x + gap;
      const y = Math.min(end.y, inside[3] - PORT_LINE_PX * kmPerPx);
      const box: Taken = [left ? x - wide : x, y - PORT_PX * kmPerPx, left ? x : x + wide, y + (PORT_LINE_PX + 4) * kmPerPx];
      out.push({ mmsi: d.s.mmsi, on, x1: d.x + dx * start, y1: d.y + dy * start, end, angle: (Math.atan2(dy, dx) * 180) / Math.PI, name: to.port.name, more, x, y, left, box });
    }
    return out;
  });
  /** a box as a row of round obstacles, for the ships' names */
  function boxSpots([x0, y0, x1, y1]: Taken) {
    const half = (y1 - y0) / 2;
    const n = Math.max(1, Math.ceil((x1 - x0) / half));
    return Array.from({ length: n + 1 }, (_, i) => ({ id: '', text: '', x: x0 + ((x1 - x0) * i) / n, y: y0 + half, r: half / kmPerPx }));
  }
  // the picked ship's name first, then the nearest: what has no room goes without
  let labels = $derived.by(() => {
    const order = [...dots].sort((a, b) => Number(b.s.mmsi === picked) - Number(a.s.mmsi === picked) || Number(b.s.mmsi === own?.mmsi) - Number(a.s.mmsi === own?.mmsi) || Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));
    const hulls = order.map((d) => ({ d, ...hullSpots(d) }));
    return placeLabels([...goings.flatMap((g) => boxSpots(g.box)), ...hulls.flatMap((h) => h.spots), ...hulls.map(({ d, r }) => ({ id: String(d.s.mmsi), x: d.x, y: d.y, text: labelText(d.s), r }))], kmPerPx, CHAR_PX, LABEL_PX * 1.15, undefined, coast);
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
  // ---- shadows from the sun or the moon: the taller a ship, the longer (#125) ----
  let minute = $derived(Math.floor(nowMs / MINUTE_MS));
  let skylight = $derived(placed.length ? lightAt(lat, lon, minute * MINUTE_MS) : null);
  let shadows = $derived.by(() => {
    const l = skylight;
    if (!l) return [];
    return drawn.map((d) => {
      const k = hullSize(d.s, kmPerPx);
      return { d, grow: kmPerPx * (!k.true && d.s.mmsi === picked ? PICKED_SCALE : 1), path: shipShadow(artOf(shipFamily(d.s.ship_type), d.s.length_m), k, facing(d.s), l) };
    });
  });
  const facing = (s: Ship) => s.heading ?? s.course ?? 0;

  // ---- bubbles behind a ship that is moving ----
  let wakesDrawn = $derived(
    drawn.map((d) => {
      const { s } = d;
      const k = hullSize(s, kmPerPx);
      const grow = !k.true && s.mmsi === picked ? PICKED_SCALE : 1;
      const dir = facing(s) - up;
      const a = (dir * Math.PI) / 180;
      const back = (k.long / 2) * grow * kmPerPx;
      const stern = { x: d.x - Math.sin(a) * back, y: d.y + Math.cos(a) * back };
      const going = isUnderWay(s) && !isUnsure(s) ? { dir: (s.course ?? facing(s)) - up, speed: s.speed! } : null;
      return { d, stern, wake: wakeOf(s.mmsi, wakes[s.mmsi], { ship: { x: d.x, y: d.y }, stern, going, size: { long: k.long * grow, wide: k.wide * grow } }, spot, nowMs, kmPerPx, `${lat},${lon},${up}`) };
    }),
  );
</script>

<!-- one ship; `marked`: a line round its own hull, outside the dark edge (#152) -->
{#snippet craft(d: Dot, marked: boolean)}
  {@const s = d.s}
  {@const fam = shipFamily(s.ship_type)}
  {@const k = hullSize(s, kmPerPx)}
  {@const grow = kmPerPx * (s.mmsi === picked && !k.true ? PICKED_SCALE : 1)}
  {@const deck = DECK[artOf(fam, s.length_m)]}
  <g class:unsure={isUnsure(s)} style="--hull:{hullFill(fam)}" transform="translate({d.x} {d.y}) rotate({facing(s) - up}) scale({(k.wide / DECK_WIDE) * grow} {(k.long / DECK_LONG) * grow})">
    {#if marked}<path d={deck[0].d} class="rim" />{/if}
    {#each deck as p, i (i)}
      {#if p.line}<path d={p.d} class="rig" style="stroke:{p.fill};stroke-width:{p.line}" />
      {:else if i === 0}<path d={p.d} class="hull" />
      {:else}<path d={p.d} fill={p.fill} />{/if}
    {/each}
  </g>
{/snippet}

{#snippet rain()}<MapRain {lat} {lon} box={viewBox} colour={palette.rain} close={rainClose} />{/snippet}

{#snippet ground(list: Piece[])}
  {#each list as p (p.id)}<rect width={p.units} height={p.units} transform={place(p)} class="earth" />{/each}
  <!-- the shoreline lies under the water, so only its land side shows, and is cut at the box, so the box's own edge does not -->
  {#each list as p (p.id)}
    <g transform={place(p)}><svg width={p.units} height={p.units} class="cut">{#if picture}<image href={picture.url} {...hillsIn(p, picture)} preserveAspectRatio="none" />{/if}<path d={p.water} class="shore" /></svg></g>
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
  aria-label="{dots.length} ships on the map. Scroll to zoom, drag to move, right-click to set where you are."
  class:dragging
  onwheel={g.onwheel}
  onpointerdown={g.onpointerdown}
  onpointermove={g.onpointermove}
  onpointerup={g.onpointerup}
  onpointercancel={g.onpointerup}
  ondblclick={g.ondblclick}
  onclick={(e) => pick(() => { if ((e.target as Element).closest('.ship')) return; if (picked !== null) onClear?.(); else hereAt?.close(); })}
  oncontextmenu={(e) => { e.preventDefault(); if (!isTurned && !(e.target as Element).closest('.ship')) hereAt?.offer(g.kmAt(e)); }}
>
  <g transform="rotate({-up})">
    <!-- close in, the hills lie on the harbour maps' land, whose shore is finer than this coastline -->
    <MapGround {lat} {lon} box={viewBox} {palette} finer={halfKm <= DETAIL_HALF_KM} bind:picture {rough} floor={halfKm >= FLOOR_HALF_KM} bind:hills>
      {#if !detailed}{@render rain()}{/if}
    </MapGround>
    {@render ground(tiles)}
    {@render ground(saved)}
    <!-- the harbour maps are land and water of their own, which would cover it -->
    {#if detailed}{@render rain()}{/if}
  </g>
  {#if placed.length && box?.height}<PlaceNames {lat} {lon} {view} {kmPerPx} {up} {taken} {shore} />{/if}
  {#if ownDot && ringed}
    {#each RINGS_MI as mi (mi)}
      {@const r = mi * KM_PER_MI}
      <g class="ring" class:on={ringAt === mi}>
        <circle cx={ownDot.x} cy={ownDot.y} {r} class="line" />
        <circle cx={ownDot.x} cy={ownDot.y} {r} class="hit" role="presentation" onpointerenter={() => (ringAt = mi)} onpointerleave={() => (ringAt = null)} />
        {#if ringAt === mi}
          <text x={ownDot.x + r * 0.71 + 3 * kmPerPx} y={ownDot.y - r * 0.71 - 3 * kmPerPx} font-size={LABEL_PX * kmPerPx}>{mi} mi · {kmWord(r)}</text>
        {/if}
      </g>
    {/each}
  {/if}
  {#each spreads as c (c.mmsi)}
    <circle cx={c.x} cy={c.y} r={c.r} class="spread" style="--hull:{c.mmsi === own?.mmsi ? 'var(--yellow)' : hullFill(c.fam)}" />
  {/each}
  {#each goings as g (g.mmsi)}
    <g class="going">
      <line x1={g.x1} y1={g.y1} x2={g.end.x} y2={g.end.y} />
      {#if g.on}<circle cx={g.end.x} cy={g.end.y} r={4.5 * kmPerPx} />
      {:else}<path d="M7 0L-4 -5V5Z" transform="translate({g.end.x} {g.end.y}) rotate({g.angle}) scale({kmPerPx})" />{/if}
      <text x={g.x} y={g.y} font-size={PORT_PX * kmPerPx} text-anchor={g.left ? 'end' : 'start'}>{g.name}</text>
      <text x={g.x} y={g.y + PORT_LINE_PX * kmPerPx} font-size={LABEL_PX * kmPerPx} text-anchor={g.left ? 'end' : 'start'} class="more">{g.more}</text>
    </g>
  {/each}
  <defs>
    <!-- one unit is as far as the bubbles reach: every ship's are drawn to it and scaled -->
    <radialGradient id="bubbles" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1">
      <stop offset="0.35" class="foam" /><stop offset="1" class="foam" stop-opacity="0" />
    </radialGradient>
  </defs>
  <g class="wakes" fill="url(#bubbles)">
    {#each wakesDrawn as { d, stern, wake } (d.s.mmsi)}
      {#if wake}
        <g transform="translate({stern.x} {stern.y}) scale({wake.long})" class:dim={picked !== null && d.s.mmsi !== picked && d.s.mmsi !== hoverId}>
          <path d={wake.under} fill-opacity="0.3" /><path d={wake.over} fill-opacity="0.95" />
        </g>
      {/if}
    {/each}
  </g>
  <!-- under every ship; solid shapes made faint as one layer, so two that overlap are no darker -->
  <g class="shadows" style:--light={skylight?.strength}>
    {#each shadows as { d, grow, path } (d.s.mmsi)}
      <path d={path} transform="translate({d.x} {d.y}) rotate({facing(d.s) - up}) scale({grow})" class:unsure={isUnsure(d.s)} class:dim={picked !== null && d.s.mmsi !== picked && d.s.mmsi !== hoverId} />
    {/each}
  </g>
  {#each drawn as d (d.s.mmsi)}
    {@const s = d.s}
    {@const isPicked = s.mmsi === picked}
    {@const isOwn = s.mmsi === own?.mmsi}
    {@const l = labels.get(String(s.mmsi))}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <g class="ship" class:picked={isPicked} class:own={isOwn} class:dim={picked !== null && !isPicked && s.mmsi !== hoverId} onpointerenter={() => onHover?.(s.mmsi)} onpointerleave={() => onHover?.(null)} onclick={() => pick(() => onPick(s.mmsi))}>
      {@render craft(d, isPicked)}
      {#if l}<text x={l.x} y={l.y} font-size={LABEL_PX * kmPerPx} class="label">{labelText(s)}</text>{/if}
    </g>
  {/each}
  <!-- drawn again over every ship, with its line; the pointer goes through to the ship itself -->
  {#if hovered && hovered.s.mmsi !== picked}
    <g class="pointed" class:own={hovered.s.mmsi === own?.mmsi}>{@render craft(hovered, true)}</g>
  {/if}
</svg>
<MapHere bind:this={hereAt} centre={{ lat, lon }} {view} {kmPerPx} {box} turned={isTurned} />
<MapZoom weather={{ close: rainClose }} {halfKm} limits={LIMITS} onZoom={(f) => (user = zoomView(view, f, LIMITS))} compass={shipDir === null ? undefined : { up, on: isTurned, title: isTurned ? 'North up' : "Your ship's bow up", onTurn: turn }} fit={{ on: !user, title: 'Fit the ships: the map follows them again', onFit: () => (user = null) }} bind:width={zoomPx.width} bind:height={zoomPx.height} />
<MapCredit credit={attrib} bind:width={creditPx} />
{#if isTurned}<span class="heading" class:under={isHeadingUnder}><b>{compassLetters(up)}</b> <span class="fig">{up}°</span></span>{/if}
{#if rough}
  <p class="note">
    {#if ports.list.length || !ports.ready}Rough coastline: no harbour map here
    {:else}<span role="status">{saving === 'failed' ? 'Could not download the ports. Check the network.' : 'Rough coastline: no harbour map here.'}</span>
      <button disabled={saving === 'busy'} onclick={savePorts}>{saving === 'busy' ? 'Saving…' : saving ? 'Try again' : 'Save ports'}</button>{/if}
  </p>
{/if}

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
  image {
    pointer-events: none;
  }
  svg.dragging {
    cursor: grabbing;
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
  /* not evenodd: a bay's shape can lie over the ocean's, and the two would cancel to land (#137). Holes run the other way
     round. The thin stroke hides the hairline where two boxes of water meet */
  .water {
    fill: var(--map-water);
    fill-rule: nonzero;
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
    fill: var(--map-pier);
  }
  .note {
    position: absolute;
    left: var(--map-gap);
    bottom: var(--map-gap);
    margin: 0;
    padding: 2px 10px;
    border-radius: var(--r-map);
    background: color-mix(in srgb, var(--well) 75%, transparent);
    font-size: 12px;
    color: var(--fg);
    pointer-events: none;
  }
  .note button {
    padding: 0 2px;
    border: 0;
    background: none;
    font-weight: 700;
    color: var(--fg-bright);
    text-decoration: underline;
    pointer-events: auto;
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
  .going {
    pointer-events: none;
  }
  .going line {
    stroke: var(--yellow);
    stroke-opacity: 0.7;
    stroke-width: 1.6;
    stroke-dasharray: 2 5;
    stroke-linecap: round;
    vector-effect: non-scaling-stroke;
  }
  .going circle {
    fill: var(--well);
    stroke: var(--yellow);
    stroke-width: 2;
    vector-effect: non-scaling-stroke;
  }
  .going path {
    fill: var(--yellow);
  }
  .going text {
    fill: var(--fg-bright);
    font-weight: 700;
    paint-order: stroke;
    stroke: var(--well);
    stroke-width: 3;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  .going .more {
    font-weight: 600;
  }
  .foam {
    stop-color: var(--map-foam);
  }
  .wakes {
    pointer-events: none;
  }
  .shadows {
    fill: var(--map-shadow);
    opacity: calc(var(--map-shadow-depth) * var(--light, 0));
    pointer-events: none;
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
  .unsure {
    opacity: 0.55;
  }
  /* it is somewhere in here; no fill, which would tint the whole sea close in. The rings are dashed, this is not */
  .spread {
    fill: none;
    stroke: var(--hull);
    stroke-opacity: 0.8;
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  .pointed,
  .rim {
    pointer-events: none;
  }
  .rim {
    fill: none;
    stroke: var(--fg-bright);
    stroke-width: 9;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  .picked .rim {
    stroke: var(--yellow);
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
    top: var(--map-gap);
    transform: translateX(-50%);
    padding: 2px 10px;
    border-radius: var(--r-map);
    background: color-mix(in srgb, var(--well) 75%, transparent);
    font-size: 14px;
    color: var(--yellow);
    pointer-events: none;
  }
  .heading.under {
    top: 32px;
  }
</style>
