// Airport weather on the local maps: an arrow that points where the wind blows to, its speed, and low cloud or fog in words.
// Issue "Maps: live weather over the ground, with a toggle" (#126), owner picked it 2026-12-25.
import * as api from './api';
import type { AirportWeather } from './api';
import { placeLabels } from './airplanes';
import { compassLetters, keepNewest } from './radio';
import { KEEP_MS } from './rain';
import { edgesOf, type Frame } from './terrain';

/** Cloud over more than half of the sky, as low as this, is low cloud: aviation's line for "marginal" weather, feet. */
export const LOW_CLOUD_FT = 3000;
/** a report older than this says nothing about now; most airports send one an hour */
const OLD_MS = 2 * 3600_000;
export type WindUnit = 'kn' | 'mph';
const PER_KT: Record<WindUnit, number> = { kn: 1, mph: 1.15078 };

function speed(w: AirportWeather, unit: WindUnit): string | null {
  if (w.wind_kt === null) return null;
  const n = (kt: number) => Math.round(kt * PER_KT[unit]);
  if (!w.wind_kt) return 'no wind';
  return `wind ${n(w.wind_kt)}${w.gust_kt ? `–${n(w.gust_kt)}` : ''} ${unit}`;
}
const isLow = (w: AirportWeather) => w.fog || (w.cloud_ft !== null && w.cloud_ft <= LOW_CLOUD_FT);

/** "wind 12 kn · cloud 700 ft"; empty when the report has neither wind nor low cloud. */
export function weatherText(w: AirportWeather, unit: WindUnit): string {
  const cloud = w.fog ? 'fog' : isLow(w) ? `cloud ${w.cloud_ft!.toLocaleString('en-US')} ft` : null;
  return [speed(w, unit), cloud].filter(Boolean).join(' · ');
}

/** All of the report in a sentence, for the pointer. */
export function weatherTitle(w: AirportWeather, unit: WindUnit): string {
  const s = speed(w, unit);
  const wind = !w.wind_kt ? s : `${s} ${w.wind_deg === null ? 'from changing directions' : `from ${compassLetters(w.wind_deg)}`}`;
  const parts = [wind, w.fog ? 'fog' : null, w.cloud_ft === null ? null : `cloud at ${w.cloud_ft.toLocaleString('en-US')} ft`, w.sees_mi === null ? null : `you can see ${w.sees_mi.replace(/^\d*\.\d+/, (n) => String(Math.round(+n * 10) / 10))} mi`];
  return `${w.name}: ${parts.filter(Boolean).join(', ')}. Airport report, NOAA ${new Date(w.at * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

export interface WeatherMark {
  w: AirportWeather;
  x: number;
  y: number;
  text: string;
}
/** marks closer to each other than this hide one another, px */
const APART_PX = 80;

/** The reports to draw in a view (km): low cloud first, then the strongest wind, and none too near one already there. */
export function weatherMarks(reports: AirportWeather[], spot: (lon: number, lat: number) => { x: number; y: number }, view: { x: number; y: number; halfKm: number }, halfW: number, kmPerPx: number, unit: WindUnit, now = Date.now()): WeatherMark[] {
  const out: WeatherMark[] = [];
  const near = APART_PX * kmPerPx;
  const first = [...reports].sort((a, b) => Number(isLow(b)) - Number(isLow(a)) || (b.wind_kt ?? 0) - (a.wind_kt ?? 0) || (a.icao < b.icao ? -1 : 1));
  for (const w of first) {
    const text = weatherText(w, unit);
    if (!text || now - w.at * 1000 > OLD_MS) continue;
    const { x, y } = spot(w.lon, w.lat);
    if (Math.abs(x - view.x) > halfW || Math.abs(y - view.y) > view.halfKm) continue;
    // one airport has one mark, whatever the source sends
    if (out.some((m) => m.w.icao === w.icao || Math.hypot(m.x - x, m.y - y) < near)) continue;
    out.push({ w, x, y, text });
  }
  return out;
}

/** the arrow reaches this far from the airport, px */
export const ARROW_FROM_PX = 9;
export const ARROW_TO_PX = 25;
type Items = Parameters<typeof placeLabels>[0];
type Placed = ReturnType<typeof placeLabels>;
const markId = (m: WeatherMark) => `~${m.w.icao}`;

/** The marks' words where the map's own symbols and names leave room. Those are placed before, so weather never moves or hides one. */
export function weatherLabels(marks: WeatherMark[], items: Items, placed: Placed, up: number, kmPerPx: number, charPx: number, linePx: number): Placed {
  const there: Items = items.flatMap((i) => {
    if (i.fixed) return [i];
    const l = placed.get(i.id);
    return [{ ...i, text: '' }, ...(l && i.text ? [{ id: '', text: i.text, fixed: true, x: l.x, y: l.y - linePx * 0.78 * kmPerPx }] : [])];
  });
  const arrows: Items = marks.flatMap(({ w, x, y }) => {
    if (w.wind_deg === null) return [];
    const a = ((w.wind_deg + 180 - up) * Math.PI) / 180;
    const mid = ((ARROW_FROM_PX + ARROW_TO_PX) / 2) * kmPerPx;
    return [{ id: '', text: '', r: (ARROW_TO_PX - ARROW_FROM_PX) / 2, x: x + mid * Math.sin(a), y: y - mid * Math.cos(a) }];
  });
  return placeLabels([...there, ...arrows, ...marks.map((m) => ({ id: markId(m), text: m.text, r: 5, x: m.x, y: m.y }))], kmPerPx, charPx, linePx);
}
/** The room those words take, for the names of seas and nations. */
export function weatherTaken(marks: WeatherMark[], labels: Placed, kmPerPx: number, charPx: number, linePx: number): [number, number, number, number][] {
  return marks.flatMap((m) => {
    const l = labels.get(markId(m));
    const r = ARROW_TO_PX * kmPerPx;
    const out: [number, number, number, number][] = [[m.x - r, m.y - r, m.x + r, m.y + r]];
    if (l) out.push([l.x, l.y - linePx * kmPerPx, l.x + m.text.length * charPx * kmPerPx, l.y + linePx * 0.3 * kmPerPx]);
    return out;
  });
}
/** Where a mark's words go. The room is a little wider than they are, so they hold to the side that is next to the airport. */
export function labelOf(labels: Placed, m: WeatherMark, kmPerPx: number, charPx: number): { x: number; y: number; anchor: 'start' | 'middle' | 'end' } | undefined {
  const l = labels.get(markId(m));
  if (!l) return;
  const wide = m.text.length * charPx * kmPerPx;
  if (l.side.startsWith('left')) return { x: l.x + wide, y: l.y, anchor: 'end' };
  if (l.side.startsWith('right')) return { x: l.x, y: l.y, anchor: 'start' };
  return { x: l.x + wide / 2, y: l.y, anchor: 'middle' };
}

export interface Reports {
  list: AirportWeather[];
  /** when they came, by this computer's clock */
  got: number;
}
const memory = new Map<string, Reports>();
const AREAS = 6;
const keyOf = (f: Frame) => `${f.site.lat} ${f.site.lon} ${f.halfHKm}`;

/** The area's reports if they were fetched lately. */
export function reportsNow(f: Frame, now = Date.now()): Reports | null {
  const r = memory.get(keyOf(f));
  return r && now - r.got < KEEP_MS ? r : null;
}
/** Fetches the area's reports; null when they cannot be had. */
export async function loadReports(f: Frame): Promise<Reports | null> {
  const b = edgesOf(f);
  const list = await api.airportWeather(b.west, b.south, b.east, b.north).catch(() => null);
  if (!list) return null;
  const out = { list, got: Date.now() };
  keepNewest(memory, keyOf(f), out, AREAS);
  return out;
}
