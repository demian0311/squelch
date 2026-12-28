// A map's view: where it looks and how far, in km from the listener, and the street-map gestures that move it.
// The Repeaters and Airplanes maps share this; each gives its own limits.

/** Where the map looks: its centre in km east and south of the listener, and how far it shows above and below the centre. */
export interface MapView {
  x: number;
  y: number;
  halfKm: number;
}

/** How close and how wide a map goes, in km above and below the centre. */
export interface MapLimits {
  nearestKm: number;
  widestKm: number;
}

/** The view centred on the listener at this half-height. */
export const viewOf = (halfKm: number): MapView => ({ x: 0, y: 0, halfKm });

/** Never closer than `nearestKm`, never wider than `widestKm`, and the edge never leaves the widest view: no bare ground past it. */
export function clampView(v: MapView, lim: MapLimits): MapView {
  const halfKm = Math.min(lim.widestKm, Math.max(lim.nearestKm, v.halfKm));
  const edge = lim.widestKm - halfKm;
  // `|| 0` keeps a -0 out of the view
  return { x: Math.min(edge, Math.max(-edge, v.x)) || 0, y: Math.min(edge, Math.max(-edge, v.y)) || 0, halfKm };
}

/**
 * The view zoomed by `factor` (under 1 = closer) so that the place `at` (km) stays where it was on screen,
 * the way a street map zooms around the pointer. Without `at` it zooms around the centre.
 */
export function zoomView(v: MapView, factor: number, lim: MapLimits, at?: { x: number; y: number }): MapView {
  const halfKm = Math.min(lim.widestKm, Math.max(lim.nearestKm, v.halfKm * factor));
  const f = halfKm / v.halfKm;
  const a = at ?? { x: v.x, y: v.y };
  return clampView({ x: a.x + (v.x - a.x) * f, y: a.y + (v.y - a.y) * f, halfKm }, lim);
}

/** A spot counts as in view inside this share of the map: at the very edge it is hard to see. */
export const SHOWN_SHARE = 0.85;
/** A spot brought into view lands inside this share: its name needs room beside it. */
export const BROUGHT_SHARE = 0.7;
/**
 * The view moved, and widened when that is not enough, so that `at` (km) shows; the same object when it shows already.
 * What was in the middle stays in view, so the user sees where the spot is from there. `aspect` is width over height; `cover` is
 * the share of the width at the right that a card lies over: a spot under it does not show.
 */
export function viewHolding(v: MapView, at: { x: number; y: number }, aspect: number, lim: MapLimits, cover = 0): MapView {
  // the middle of the part no card covers, and that part's own shape
  const off = aspect * cover;
  const free = aspect - off;
  const x = v.x - off * v.halfKm;
  // half-heights needed to reach the spot from there
  const reach = Math.max(Math.abs(at.x - x) / free, Math.abs(at.y - v.y));
  if (reach <= v.halfKm * SHOWN_SHARE) return v;
  const halfKm = Math.min(lim.widestKm, Math.max(v.halfKm, reach / 2 / BROUGHT_SHARE));
  // the limits hold for the part no card covers, so bare ground can show only under the card
  const w = clampView({ x: (x + at.x) / 2, y: (v.y + at.y) / 2, halfKm }, lim);
  return { ...w, x: w.x + off * halfKm };
}

/** Distance rings to choose from, km. */
export const RING_STEPS_KM = [1, 2, 5, 10, 20, 25, 50, 100, 200, 400];
/** The widest ring that fits the view: `share` of its half-height at most. */
export function ringKm(halfKm: number, share = 1, steps = RING_STEPS_KM): number {
  return steps.filter((d) => d <= halfKm * share).at(-1) ?? steps[0];
}

/** A wheel notch zooms this much; a line-mode wheel reports lines, not pixels. */
export const WHEEL_STEP = 0.0015;
export const LINE_PX = 16;
/** One press of + or −. */
export const BUTTON_STEP = 0.6;
/** A press that moves less than this is a click, not a drag. */
const DRAG_PX = 3;

export interface GestureTarget {
  view: () => MapView;
  kmPerPx: () => number;
  svg: () => SVGSVGElement | null | undefined;
  limits: () => MapLimits;
  onView: (v: MapView) => void;
  /** a drag started or ended: the cursor changes */
  onDragging?: (dragging: boolean) => void;
}

/**
 * Zoom and pan like a street map: scroll zooms around the pointer, drag pans, double-click zooms in.
 * A press is captured only once it is a drag, so a plain press still clicks the mark under it;
 * `dragged()` is true right after a drag, so the click that follows one is not a pick.
 */
export function mapGestures(t: GestureTarget) {
  let drag: { id: number; x: number; y: number; view: MapView; moved: boolean } | null = null;
  let dragged = false;
  function kmAt(e: { clientX: number; clientY: number }) {
    const r = t.svg()!.getBoundingClientRect();
    const v = t.view();
    const k = t.kmPerPx();
    return { x: v.x + (e.clientX - r.left - r.width / 2) * k, y: v.y + (e.clientY - r.top - r.height / 2) * k };
  }
  return {
    kmAt,
    dragged: () => dragged,
    /** The map's km changed meaning (a new origin): a drag under way goes on in the new ones. */
    rebase(to: (v: MapView) => MapView) {
      if (drag) drag.view = to(drag.view);
    },
    onwheel(e: WheelEvent) {
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * LINE_PX : e.deltaY;
      t.onView(zoomView(t.view(), Math.exp(dy * WHEEL_STEP), t.limits(), kmAt(e)));
    },
    onpointerdown(e: PointerEvent) {
      if (e.button !== 0) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, view: t.view(), moved: false };
    },
    onpointermove(e: PointerEvent) {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < DRAG_PX) return;
      if (!drag.moved) {
        t.svg()?.setPointerCapture(drag.id);
        t.onDragging?.(true);
      }
      drag.moved = true;
      const k = t.kmPerPx();
      t.onView(clampView({ ...drag.view, x: drag.view.x - dx * k, y: drag.view.y - dy * k }, t.limits()));
    },
    onpointerup() {
      dragged = !!drag?.moved;
      drag = null;
      t.onDragging?.(false);
    },
    ondblclick(e: MouseEvent) {
      t.onView(zoomView(t.view(), 0.5, t.limits(), kmAt(e)));
    },
  };
}
