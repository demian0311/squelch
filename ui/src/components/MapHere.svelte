<script lang="ts" module>
  /** What App gives every map: whether a place may be set by hand (not while your ship's own position is known), and how. */
  export interface ImHere {
    readonly offered: boolean;
    set: (lat: number, lon: number) => void;
    /** The place just set here, while it can be taken back; `was` is the location before it. */
    readonly last: { lat: number; lon: number; was: string } | null;
    undo: () => void;
    /** Keep the place just set. */
    keep: () => void;
  }
  export const IM_HERE = Symbol('im here');
</script>

<script lang="ts">
  // A right click on empty map offers "I'm here" at that spot (a plain click did, and was hit by accident); a click on it makes the spot your location. The map moves under it. Undo then stands at the spot for a while.
  import { getContext } from 'svelte';
  import type { MapView } from '../lib/mapview';
  import { fromKm, toKm, type Site } from '../lib/terrain';
  import Icon from './Icon.svelte';

  interface Props {
    centre: Site;
    view: MapView;
    kmPerPx: number;
    box: { width: number; height: number } | undefined;
    /** The map is not north up, so no spot can be placed on it. */
    turned?: boolean;
  }
  let { centre, view, kmPerPx, box, turned = false }: Props = $props();

  const place = getContext<ImHere | undefined>(IM_HERE);
  let spot = $state.raw<{ lat: number; lon: number } | null>(null);

  /** A right click on nothing, in the map's km: the offer opens there, or moves there. */
  export function offer(at: { x: number; y: number }) {
    if (!place?.offered) return void (spot = null);
    const [lon, lat] = fromKm(centre, at.x, at.y);
    spot = { lat, lon };
  }

  export function close() {
    spot = null;
  }

  let offered = $derived(place?.offered ? spot : null);
  let last = $derived(offered ? null : (place?.last ?? null));
  let at = $derived.by(() => {
    const spot = offered ?? last;
    if (!spot || !box || turned) return null;
    // from the place itself: a map's middle may move while the offer is open
    const [x, y] = toKm(centre, spot.lon, spot.lat);
    const left = box.width / 2 + (x - view.x) / kmPerPx;
    const top = box.height / 2 + (y - view.y) / kmPerPx;
    return left > 0 && left < box.width && top > 0 && top < box.height ? { left, top } : null;
  });
  function choose() {
    if (spot) place!.set(spot.lat, spot.lon);
    spot = null;
  }
  function onkeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape' || !at) return;
    if (offered) spot = null;
    else place!.keep();
    e.stopImmediatePropagation();
    e.preventDefault();
  }
</script>

<svelte:window onkeydowncapture={onkeydown} />
{#if at && offered}
  <button type="button" style:left="{at.left}px" style:top="{at.top}px" onclick={choose} title="Make this your location: {offered.lat.toFixed(2)}, {offered.lon.toFixed(2)}"><Icon name="pin" size={16} />I'm here</button>
{:else if at && last}
  <!-- the second click of a double click on "I'm here" lands here -->
  <button type="button" class="undo" style:left="{at.left}px" style:top="{at.top}px" onclick={(e) => e.detail < 2 && place!.undo()} title={last.was ? `Back to ${last.was}` : 'Back to no location'}>Undo</button>
{/if}

<style>
  button {
    position: absolute;
    z-index: 3;
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 6px 12px 6px 9px;
    /* the point of the tail is the spot clicked */
    transform: translate(-50%, calc(-100% - 7px));
    border: 0;
    border-radius: var(--r);
    background: var(--accent);
    color: var(--on);
    font-weight: 700;
    white-space: nowrap;
  }
  button::after {
    content: '';
    position: absolute;
    left: calc(50% - 7px);
    top: 100%;
    border: 7px solid transparent;
    border-bottom: 0;
    border-top-color: var(--accent);
  }
  .undo {
    padding: 6px 12px;
    background: var(--panel);
    color: var(--fg);
  }
  .undo::after {
    border-top-color: var(--panel);
  }
  button:focus-visible {
    outline: 2px solid var(--fg);
    outline-offset: 2px;
  }
</style>
