// Repeaters on the map: where each sits from the listener, and whether it is likely in reach.
import type { Band, Repeater } from './api';
import { clampView as clampMapView, viewOf, zoomView as zoomMapView, type MapLimits, type MapView } from './mapview';

/** How to make a repeater list: the steps, a prompt for an AI and the file's format. */
export const REPEATER_HELP = 'https://github.com/demian0311/squelch/blob/main/docs/repeaters.md';

/**
 * Typical reach per band, in km. The lists have no power or antenna height,
 * so one figure per band stands in; a mountaintop site reaches much further.
 */
export const REACH_KM: Record<string, number> = { '6m': 60, '2m': 50, '125': 40, '70cm': 30 };

// a repeater also listed in one of these may be digital only; of them, the app plays DMR
const DIGITAL = ['DMR', 'P25', 'NXDN', 'D-STAR', 'M17'];
/** The digital mode the app plays; a repeater listed under it opens in that mode. */
export const PLAYS = 'DMR';

/** Zoomed all the way out the map shows this far above and below the listener, in km: past it there is nothing to hear. */
export const WIDEST_KM = 75;
/** Zoomed all the way in: repeaters sharing one tower are the only ones still on top of each other. */
export const NEAREST_KM = 1.5;
/** Marks nearer than this on screen fold into one badge. */
export const BUNCH_PX = 12;
/** How far a fanned-out mark sits from the tower it shares, in pixels. */
export const FAN_PX = 24;
/** A badge's radius on screen for this many repeaters, and the radius of a mark kept apart (the tuned one is drawn twice a dot). */
export const badgeRadius = (n: number) => Math.min(12, 8 + Math.floor(n / 4));
export const APART_PX = 10;

// a signal this close to a repeater's output is taken to be that repeater
const ON_AIR_HZ = 5_000;

// how long a repeater still counts as on air after its signal stops
const HOLD_MS = 3_000;
// a reading rises at once and falls this fast, so the circles don't jump while someone talks
const FALL_DB_PER_SEC = 3;
// how far the on-air circles travel, by dB above the noise: [below this dB, share of their full size]
const REACH_STEPS = [[15, 0.5], [25, 0.75], [35, 1]];
const STRONGEST_REACH = 1.3;

export interface HeardOutput {
  snr: number;
  at: number;
}

export interface RepeaterPoint {
  id: string;
  hz: number;
  call: string;
  city: string;
  /** km east and south of the listener, so +y runs down the screen */
  x: number;
  y: number;
  km: number;
  reach: boolean;
  /** the digital mode it is also listed under, when it may be digital only */
  digital: string | null;
}

const EARTH_KM = 6371;
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in km. */
export function kmBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.sqrt(h));
}

/** The band's repeaters placed around `site`, nearest first. */
export function repeaterPoints(list: Repeater[], band: Band, site: { lat: number; lon: number }): RepeaterPoint[] {
  const reachKm = REACH_KM[band.id] ?? 0;
  const kmPerLon = (EARTH_KM * Math.PI * Math.cos(rad(site.lat))) / 180;
  const kmPerLat = (EARTH_KM * Math.PI) / 180;
  return list
    .filter((r) => r.mhz >= band.low_mhz && r.mhz <= band.high_mhz)
    .map((r) => {
      const km = kmBetween(site, r);
      return {
        id: r.id,
        hz: Math.round(r.mhz * 1e6),
        call: r.call,
        city: r.city,
        x: (r.lon - site.lon) * kmPerLon,
        y: (site.lat - r.lat) * kmPerLat,
        km,
        reach: km <= reachKm,
        digital: r.modes.find((m) => DIGITAL.includes(m)) ?? null,
      };
    })
    // listed only under a digital mode nothing here decodes: not drawn, not a row (owner's call 2026-11-05)
    .filter((p) => !undecoded(p))
    .sort((a, b) => a.km - b.km);
}

/**
 * Output frequencies with a signal on them now, with the strongest signal's dB above the noise.
 * A signal under the squelch level (dB above the noise, 0 = off) would be muted, so it does not ring.
 */
export function liveOutputs(points: RepeaterPoint[], signals: { hz: number; snr_db: number }[], squelchDb = 0): Map<number, number> {
  const live = new Map<number, number>();
  for (const s of signals) {
    if (s.snr_db < squelchDb) continue;
    let best: number | null = null;
    for (const p of points) if (Math.abs(p.hz - s.hz) <= ON_AIR_HZ && (best === null || Math.abs(p.hz - s.hz) < Math.abs(best - s.hz))) best = p.hz;
    if (best !== null) live.set(best, Math.max(live.get(best) ?? -Infinity, s.snr_db));
  }
  return live;
}

/** Output frequencies heard lately: a pause between words or a dropped detection must not end the rings. */
export function heldOutputs(prev: Map<number, HeardOutput>, live: Map<number, number>, now: number): Map<number, HeardOutput> {
  const held = new Map([...prev].filter(([, h]) => now - h.at < HOLD_MS));
  // nothing heard and nothing dropped: the same map, so what reads it does not run again
  if (!live.size && held.size === prev.size) return prev;
  for (const [hz, snr] of live) {
    const was = prev.get(hz);
    held.set(hz, { snr: was ? Math.max(snr, was.snr - (FALL_DB_PER_SEC * (now - was.at)) / 1000) : snr, at: now });
  }
  return held;
}

/** The same outputs at the same levels. */
export const sameLevels = (a: Map<number, number>, b: Map<number, number>) => a.size === b.size && [...a].every(([hz, snr]) => b.get(hz) === snr);

/** The repeaters on the air. A shared frequency is taken to be the nearest one; `points` is nearest first. `prev` itself when they are the same ones, so a change of level alone does not regroup and relabel the map. */
export function onAirPoints(prev: RepeaterPoint[], points: RepeaterPoint[], live: Map<number, number>): RepeaterPoint[] {
  const seen = new Set<number>();
  const next = points.filter((p) => live.has(p.hz) && !seen.has(p.hz) && seen.add(p.hz));
  return next.length === prev.length && next.every((p, i) => p === prev[i]) ? prev : next;
}

/** The Repeaters map's limits: never closer than `NEAREST_KM`, never wider than `WIDEST_KM`. */
export const REP_LIMITS: MapLimits = { nearestKm: NEAREST_KM, widestKm: WIDEST_KM };
export type { MapView };
export const DEFAULT_VIEW: MapView = viewOf(WIDEST_KM);
/** `mapview`'s clamp with this map's limits. */
export const clampView = (v: MapView) => clampMapView(v, REP_LIMITS);
/** `mapview`'s zoom with this map's limits. */
export const zoomView = (v: MapView, factor: number, at?: { x: number; y: number }) => zoomMapView(v, factor, REP_LIMITS, at);

/** Within this many km two repeaters are taken to share one tower. */
const SAME_SITE_KM = 0.05;
const sameSite = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) < SAME_SITE_KM && Math.abs(a.y - b.y) < SAME_SITE_KM;
/** Every repeater on one tower: no zoom takes them apart, so a click fans them out where they stand (`mapMarks`' `fanAt`). */
export const oneSite = (points: { x: number; y: number }[]) => points.every((p) => sameSite(p, points[0]));

/**
 * How far in to go, in km above and below the centre, for a badge's repeaters to come apart: one click opens it.
 * The closest pair on different towers sets it, with room to spare; repeaters sharing a tower are left to fan out.
 */
export function openHalfKm(points: RepeaterPoint[], kmPerPx: number, halfKm: number, bunchPx = BUNCH_PX): number {
  let closest = Infinity;
  for (let i = 0; i < points.length; i++)
    for (let j = i + 1; j < points.length; j++) {
      const d = Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y);
      if (d >= SAME_SITE_KM && d < closest) closest = d;
    }
  if (closest === Infinity) return NEAREST_KM;
  const want = (halfKm * closest) / (kmPerPx * bunchPx * 1.5);
  return Math.max(NEAREST_KM, Math.min(want, halfKm * 0.6));
}

/** What a repeater's colour says: can it be heard here. */
export type Hue = 'green' | 'blue' | 'red';
/** Green: FM, the band should reach it. Blue: DMR, which the app plays. Red: probably too far. */
export function hueOf(p: Pick<RepeaterPoint, 'reach' | 'digital'>): Hue {
  return p.digital === PLAYS ? 'blue' : p.reach ? 'green' : 'red';
}
/** Listed under a digital mode nothing here decodes (D-STAR, NXDN, M17, conventional P25): drawn hollow. */
export function undecoded(p: Pick<RepeaterPoint, 'digital'>): boolean {
  return p.digital !== null && p.digital !== PLAYS;
}

/** One thing drawn on the map: a repeater, or a count badge standing for several too close to tell apart. */
export type Mark =
  | { kind: 'one'; p: RepeaterPoint; x: number; y: number; /** the tower it shares, when fanned out */ from?: { x: number; y: number } }
  | { kind: 'many'; points: RepeaterPoint[]; x: number; y: number; hue: Hue; /** the tower it shares with a mark kept apart, when moved off it */ from?: { x: number; y: number } };

/**
 * Repeaters folded into badges wherever two sit within `bunchPx` of each other on screen, nearest first so a
 * badge forms around the nearest. At the nearest zoom nothing folds: repeaters on one tower fan out around it
 * instead, each a target of its own. Those in `apart` (the tuned one, those on air) never fold: they are what
 * the map is showing. The tower at `fanAt` (a badge the user opened) fans out at any zoom, all of it, kept
 * ones included. Positions are in km.
 */
export function mapMarks(points: RepeaterPoint[], kmPerPx: number, nearest: boolean, apart: Set<string | null> = new Set(), fanAt: { x: number; y: number } | null = null, bunchPx = BUNCH_PX, fanPx = FAN_PX): Mark[] {
  const out: Mark[] = [];
  const used = new Set<number>();
  const cell = bunchPx * kmPerPx;
  const fan = (group: RepeaterPoint[], at: { x: number; y: number }) => {
    const r = fanPx * kmPerPx;
    group.forEach((p, k) => {
      const ang = -Math.PI / 2 + (k * 2 * Math.PI) / group.length;
      out.push({ kind: 'one', p, x: at.x + r * Math.cos(ang), y: at.y + r * Math.sin(ang), from: { x: at.x, y: at.y } });
    });
  };
  if (fanAt) {
    const opened = points.flatMap((p, i) => (sameSite(p, fanAt) ? [i] : []));
    if (opened.length > 1) {
      opened.forEach((i) => used.add(i));
      fan(opened.map((i) => points[i]), points[opened[0]]);
    }
  }
  for (let i = 0; i < points.length; i++) {
    if (used.has(i)) continue;
    const a = points[i];
    const group = [a];
    used.add(i);
    for (let j = i + 1; j < points.length && !apart.has(a.id); j++) {
      if (used.has(j)) continue;
      const b = points[j];
      if (apart.has(b.id)) continue;
      if (nearest ? sameSite(a, b) : Math.hypot(a.x - b.x, a.y - b.y) < cell) {
        group.push(b);
        used.add(j);
      }
    }
    if (group.length === 1) out.push({ kind: 'one', p: a, x: a.x, y: a.y });
    else if (nearest) fan(group, a);
    else {
      const x = group.reduce((s, p) => s + p.x, 0) / group.length;
      const y = group.reduce((s, p) => s + p.y, 0) / group.length;
      const hue: Hue = group.some((p) => p.reach && !p.digital) ? 'green' : group.some((p) => p.digital === PLAYS) ? 'blue' : 'red';
      out.push({ kind: 'many', points: group, x, y, hue });
    }
  }
  // a badge on the tower of a mark kept apart would hide under it: it moves beside it, on a line to the tower
  const kept = points.filter((p) => apart.has(p.id));
  for (const m of out) {
    if (m.kind !== 'many') continue;
    const r = badgeRadius(m.points.length);
    const under = kept.find((p) => Math.hypot(p.x - m.x, p.y - m.y) < (r + APART_PX) * kmPerPx);
    if (under) {
      m.from = { x: m.x, y: m.y };
      m.x = under.x + (r + APART_PX + 4) * kmPerPx;
      m.y = under.y;
    }
  }
  return out;
}

/** How far a repeater's on-air circles travel for a signal this many dB above the noise. */
export function ringReach(snr: number): number {
  return REACH_STEPS.find(([db]) => snr < db)?.[1] ?? STRONGEST_REACH;
}

/** Town names to print on the map: those with the most repeaters, at the middle of their repeaters. */
export function townLabels(points: RepeaterPoint[], max: number): { name: string; x: number; y: number }[] {
  const towns = new Map<string, { n: number; x: number; y: number }>();
  for (const p of points) {
    const t = towns.get(p.city) ?? { n: 0, x: 0, y: 0 };
    towns.set(p.city, { n: t.n + 1, x: t.x + p.x, y: t.y + p.y });
  }
  return [...towns]
    .sort((a, b) => b[1].n - a[1].n)
    .slice(0, max)
    .map(([name, t]) => ({ name, x: t.x / t.n, y: t.y / t.n }));
}
