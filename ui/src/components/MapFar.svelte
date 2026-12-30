<svelte:options namespace="svg" />

<script lang="ts">
  // How far off a craft is: a line from you to it, and the distance halfway along the part in view. Used twice per map:
  // the line goes under the craft, the label (`label`) over everything.
  import { lineInView, type MapView } from '../lib/mapview';

  interface Props {
    from: { x: number; y: number };
    to: { x: number; y: number };
    /** half of each one's drawing on screen, px */
    fromPx: number;
    toPx: number;
    text: string;
    view: MapView;
    aspect: number;
    kmPerPx: number;
    label?: boolean;
  }
  let { from, to, fromPx, toPx, text, view, aspect, kmPerPx, label = false }: Props = $props();

  const TEXT_PX = 11;
  const HIGH_PX = TEXT_PX + 7;
  const PAD_PX = 7;
  let wide = $derived(text.length * TEXT_PX * 0.56 + 2 * PAD_PX);
  let at = $derived.by(() => {
    const seen = label ? lineInView(from, to, view, aspect) : null;
    if (!seen) return null;
    const [a, b] = seen;
    const x = (a.x + b.x) / 2;
    if (Math.hypot(b.x - a.x, b.y - a.y) >= (wide + fromPx + toPx) * kmPerPx) return { x, y: (a.y + b.y) / 2 };
    // no room between the two: under both, but on the map
    const under = Math.max(a.y, b.y) + (Math.max(fromPx, toPx) + HIGH_PX) * kmPerPx;
    return { x, y: Math.min(under, view.y + view.halfKm - HIGH_PX * kmPerPx) };
  });
</script>

{#if !label}
  <path d="M{from.x} {from.y}L{to.x} {to.y}" class="under" />
  <path d="M{from.x} {from.y}L{to.x} {to.y}" />
{:else if at}
  <g transform="translate({at.x} {at.y}) scale({kmPerPx})" class="far">
    <rect x={-wide / 2} y={-HIGH_PX / 2} width={wide} height={HIGH_PX} rx={HIGH_PX / 2} />
    <text y={TEXT_PX * 0.36} font-size={TEXT_PX} text-anchor="middle">{text}</text>
  </g>
{/if}

<style>
  path {
    fill: none;
    stroke: var(--fg-bright);
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  .under {
    stroke: var(--well);
    stroke-width: 4;
    stroke-opacity: 0.6;
  }
  .far {
    pointer-events: none;
  }
  rect {
    fill: var(--well);
  }
  text {
    fill: var(--fg-bright);
    font-weight: 700;
  }
</style>
