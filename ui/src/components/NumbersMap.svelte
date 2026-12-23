<script lang="ts">
  // Where number stations transmit from: the listener, the sites of what is on air (red) and next (amber), a line from
  // the picked station's sites to the listener. Framed on everything drawn, like a cropped world map.
  import { geoEquirectangular, geoPath } from 'd3-geo';
  import { feature } from 'topojson-client';
  import type { GeometryCollection, Topology } from 'topojson-specification';
  import land110 from 'world-atlas/land-110m.json';
  import type { Site } from '../lib/numbers';

  interface Props {
    site: { lat: number; lon: number } | null;
    onAir: Site[];
    next: Site[];
    /** The picked station's sites: lines to the listener. */
    picked: Site[];
  }
  let { site, onAir, next, picked }: Props = $props();

  // x = lon + 180, y = 90 − lat: one unit per degree, as on the space station map.
  const path = geoPath(geoEquirectangular().scale(180 / Math.PI).translate([180, 90]).precision(0.1));
  const topo = land110 as unknown as Topology<{ land: GeometryCollection }>;
  const land = path(feature(topo, topo.objects.land)) ?? '';
  const PAD = 12;

  let view = $derived.by(() => {
    const pts = [...onAir, ...next, ...picked, ...(site ? [site] : [])];
    if (!pts.length) return '0 0 360 180';
    const xs = pts.map((p) => p.lon + 180);
    const ys = pts.map((p) => 90 - p.lat);
    const x0 = Math.max(0, Math.min(...xs) - PAD);
    const x1 = Math.min(360, Math.max(...xs) + PAD);
    const y0 = Math.max(0, Math.min(...ys) - PAD);
    const y1 = Math.min(180, Math.max(...ys) + PAD);
    return `${x0} ${y0} ${Math.max(40, x1 - x0)} ${Math.max(24, y1 - y0)}`;
  });
  let k = $derived(Math.max(0.35, Number(view.split(' ')[2]) / 360));
  const key = (s: Site) => `${s.lat},${s.lon}`;
  let lines = $derived(site ? picked.map((p) => path({ type: 'LineString', coordinates: [[p.lon, p.lat], [site.lon, site.lat]] }) ?? '') : []);
  // one dot per place, on air over next
  let dots = $derived.by(() => {
    const m = new Map<string, { s: Site; air: boolean }>();
    for (const s of next) m.set(key(s), { s, air: false });
    for (const s of onAir) m.set(key(s), { s, air: true });
    return [...m.values()];
  });
</script>

<svg viewBox={view} preserveAspectRatio="xMidYMid meet" role="img" aria-label="Where number stations transmit from">
  <rect x="0" y="0" width="360" height="180" class="sea" />
  <path d={land} class="land" />
  {#each lines as d, i (i)}<path {d} class="casing" /><path {d} class="line" />{/each}
  {#each dots as { s, air } (key(s))}
    <circle cx={s.lon + 180} cy={90 - s.lat} r={3 * k} class={air ? 'air' : 'next'} />
    <text x={s.lon + 180 + 4 * k} y={90 - s.lat + 1.5 * k} font-size={5 * k}>{s.name}</text>
  {/each}
  {#if site}<circle cx={site.lon + 180} cy={90 - site.lat} r={3 * k} class="you" /><text x={site.lon + 180 + 4 * k} y={90 - site.lat + 1.5 * k} font-size={5 * k}>You</text>{/if}
</svg>

<style>
  svg {
    display: block;
    width: 100%;
    height: 100%;
    background: var(--map-water);
  }
  .sea {
    fill: var(--map-water);
  }
  .land {
    fill: var(--map-land);
    stroke: var(--map-shore);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  /* a dark edge, so a coloured line reads on land and on water */
  .casing {
    fill: none;
    stroke: var(--bg-darker);
    stroke-opacity: 0.45;
    stroke-width: 4;
    vector-effect: non-scaling-stroke;
  }
  circle {
    stroke: var(--bg-darker);
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
  }
  .line {
    fill: none;
    stroke: var(--red);
    stroke-width: 2;
    stroke-dasharray: 6 4;
    vector-effect: non-scaling-stroke;
  }
  .air {
    fill: var(--red);
  }
  .next {
    fill: var(--yellow);
  }
  .you {
    fill: var(--green);
  }
  text {
    fill: var(--fg-bright);
    paint-order: stroke;
    stroke: var(--bg-darker);
    stroke-width: 3;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
</style>
