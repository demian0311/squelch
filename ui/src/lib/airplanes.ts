// The Airplanes screen's logic: one plane, with what is known about it from each source, in plain words.
import * as unit from './units.svelte';
import type { AcarsMessage, Aircraft, Airport, AirportChannel, BandPlan } from './api';
import { toKm } from './terrain';
import { acarsPosition, labelName } from './acars';
import airlines from './airlines.json';
import { kmBetween } from './repeaters';
import { bearing } from './ships';

/** Seconds the dongle spends on each job while watching. */
export const AIR_TURNS = { planesS: 20, messagesS: 10 };

const AIRLINES = airlines as unknown as Record<string, [string, string]>;

/** The rail shows one entry for everything about aircraft, under the voice band's id. */
export function oneAirplanes(plan: BandPlan): BandPlan {
  const bands = plan.bands.filter((b) => b.decoder !== 'adsb' && b.decoder !== 'acars').map((b) => (b.id === 'air' ? { ...b, name: 'Airplanes', sub: 'Map, messages, pilots' } : b));
  return { ...plan, groups: plan.groups.filter((g) => bands.some((b) => b.group === g.id)), bands };
}

/** AAL2981 as "American 2981"; anything else as it is. */
export function friendlyCallsign(callsign: string): string {
  const m = callsign.match(/^([A-Z]{3})(\d.*)$/);
  const a = m && AIRLINES[m[1]];
  return a ? `${a[1]} ${m![2]}` : callsign;
}

export const planeName = (a: Aircraft) => (a.callsign ? friendlyCallsign(a.callsign) : (a.registration ?? 'Unknown plane'));

/** A message's flight number (AA2981, F90214) as the callsign's parts, to match a plane's. */
export function flightOf(callsign: string | null): string | null {
  const m = callsign?.match(/^([A-Z]{3})0*(\d.*)$/);
  const iata = m && AIRLINES[m[1]]?.[0];
  return iata ? `${iata}${m![2]}` : null;
}

const flightKey = (f: string) => f.slice(0, 2) + f.slice(2).replace(/^0+/, '');

/** A message's sender as a name: "American 2981" from AA2981 when the airline is known. */
const IATA_NAMES = new Map(Object.values(AIRLINES).filter((a) => a[0]).map((a) => [a[0], a[1]]));
export function messageSender(m: { flight: string; registration: string }): string {
  const name = m.flight && IATA_NAMES.get(m.flight.slice(0, 2));
  if (name && /^\d/.test(m.flight.slice(2))) return `${name} ${m.flight.slice(2).replace(/^0+/, '')}`;
  return m.flight || m.registration;
}

const plainReg = (r: string) => r.replace(/[.-]/g, '');

/** For each message the first plane in `list` with a place that `isFrom` matches, looked up rather than searched per row. */
export function placedSenders(list: Aircraft[]): (m: AcarsMessage) => Aircraft | undefined {
  const byReg = new Map<string, number>();
  const byFlight = new Map<string, number>();
  const first = (map: Map<string, number>, key: string, i: number) => map.has(key) || map.set(key, i);
  list.forEach((a, i) => {
    if (a.lat === null) return;
    if (a.registration) first(byReg, plainReg(a.registration), i);
    const f = flightOf(a.callsign);
    if (f) first(byFlight, flightKey(f), i);
  });
  return (m) => list[Math.min(byReg.get(plainReg(m.registration)) ?? Infinity, (m.flight ? byFlight.get(flightKey(m.flight)) : undefined) ?? Infinity)];
}

/** Same airframe by tail number, or same flight number from the airline's codes. */
export function isFrom(m: AcarsMessage, a: Aircraft): boolean {
  if (a.registration && plainReg(m.registration) === plainReg(a.registration)) return true;
  const f = flightOf(a.callsign);
  return !!f && !!m.flight && flightKey(m.flight) === flightKey(f);
}

/**
 * Where the plane says it goes. The layouts are read off messages on air 2026-11-03, none is published:
 * "FLT 1018 MIA-MCO", "#DFBD3MF03STL FLL", "/WX02EN03KFLLKATL", ",KMIA,KFLL,".
 */
export function routeIn(text: string): { from: string; to: string } | null {
  const r =
    text.match(/\bFLT \d+ ([A-Z]{3})-([A-Z]{3})\b/) ??
    text.match(/D3M\w{3}([A-Z]{3}) ([A-Z]{3})\b/) ??
    text.match(/\/WX\d+EN\d+(K[A-Z]{3})(K[A-Z]{3})/) ??
    text.match(/,(K[A-Z]{3}),(K[A-Z]{3}),/) ??
    text.match(/DEPMSG \S+ ([A-Z]{4})\/([A-Z]{4})\b/) ??
    text.match(/[A-Z]{3}\d{1,4}([A-Z]{4})([A-Z]{4})\d{12}/) ??
    text.match(/_[A-Z0-9-]+\s+([A-Z]{4})([A-Z]{4})\d/);
  return r ? { from: r[1], to: r[2] } : null;
}

export function routeOf(messages: AcarsMessage[]): { from: string; to: string } | null {
  for (const m of messages) {
    const r = routeIn(m.text);
    if (r) return r;
  }
  return null;
}

/**
 * Positions a message holds: the documented layouts, then the run N25498W079598 followed by a time (degrees, minutes
 * and tenths), read off H1 telemetry on air 2026-11-03. Route points in flight plans (#M1B) have no time after them.
 */
export function positionsIn(m: { label: string; text: string }): { lat: number; lon: number }[] {
  const one = acarsPosition(m);
  if (one) return [one];
  if (m.label !== 'H1' || !m.text.startsWith('#DFB')) return [];
  const out: { lat: number; lon: number }[] = [];
  for (const r of m.text.replace(/\s+/g, '').matchAll(/([NS])(\d{2})(\d{3})([EW])(\d{3})(\d{3})\d{6}/g)) {
    const lat = (+r[2] + +r[3] / 600) * (r[1] === 'S' ? -1 : 1);
    const lon = (+r[5] + +r[6] / 600) * (r[4] === 'W' ? -1 : 1);
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) out.push({ lat, lon });
  }
  return out;
}

export interface MessageReading {
  /** What it is, in a few words. */
  title: string;
  facts: { label: string; value: string }[];
  /** Why the rest of the text stays unread. */
  note?: string;
}

const NO_KEY = "The airline's or maker's own format. No public key to these numbers was found.";
/** libacars, media-adv.c: the links a media advisory can name. */
const LINKS: Record<string, string> = { V: 'VHF radio', S: 'satellite', H: 'HF radio', G: 'satellite', C: 'satellite', '2': 'digital VHF radio', X: 'satellite', I: 'satellite' };

/** "NO DATA FROM  PHC2" to "No data from PHC2": words with digits are names of parts. */
function plainWords(s: string): string {
  const out = s.trim().split(/\s+/).map((w) => (/\d/.test(w) ? w : w.toLowerCase())).join(' ');
  return out.charAt(0).toUpperCase() + out.slice(1);
}
const clock = (hhmm: string) => `${hhmm.slice(0, 2)}:${hhmm.slice(2, 4)}`;

/**
 * What a message says, as far as can be told. Label 21, 22 and media advisories follow published layouts; the rest are
 * patterns read off air 2026-11-03, so only what the text spells out is claimed. Text is kept for the reader either way.
 */
export function messageReading(m: { label: string; text: string }, known: Airport[] = []): MessageReading {
  // a joined message whose first block was not heard opens with an ellipsis
  const text = m.text.replace(/^…\s*/, '');
  const place = (code: string) => {
    const a = known.find((x) => x.ident === code || x.iata === code);
    return a?.city || code;
  };
  const route = routeIn(text);
  const facts = route ? [{ label: 'Route', value: routeText(route, known) }] : [];
  if (!text) return { title: labelName(m.label) || 'Empty message', facts };
  if (positionsIn(m).length) return { title: 'Reported where it was', facts };

  const adv = m.label === 'SA' && text.match(/^0([EL])([VSHGC2XI])(\d{6})([VSHGC2XI]*)/);
  if (adv) {
    const also = [...adv[4]].map((c) => LINKS[c]).filter((v, k, all) => all.indexOf(v) === k);
    return { title: `Radio link ${adv[1] === 'E' ? 'connected' : 'lost'}: ${LINKS[adv[2]]}`, facts: [{ label: 'When', value: `${clock(adv[3])} UTC` }, ...(also.length ? [{ label: 'Links working', value: also.join(', ') }] : [])] };
  }
  const report = text.match(/^#CFB(FLR|WRN)\/(?:FR|WN)\d{6}(\d{4})\d*([^\n]+)/);
  if (report) {
    if (/AUTO FLT AP OFF/.test(report[3])) return { title: 'Autopilot off', facts: [{ label: 'When', value: `${clock(report[2])} UTC` }] };
    if (/AUTO FLT A\/THR OFF/.test(report[3])) return { title: 'Autothrottle off', facts: [{ label: 'When', value: `${clock(report[2])} UTC` }] };
    const [what, part] = report[3].split(':').reverse();
    return { title: `${report[1] === 'FLR' ? 'Fault' : 'Cockpit warning'}: ${plainWords(what)}`, facts: [{ label: 'When', value: `${clock(report[2])} UTC` }, ...(part ? [{ label: 'System', value: part }] : [])] };
  }
  if (text.startsWith('#CFB')) {
    const sys = text.match(/C-[A-Z]+ ([A-Z][A-Z ]+?)\s+(?:REAL|\n)/);
    return { title: sys ? `Maintenance report: ${plainWords(sys[1])}` : 'Maintenance report', facts, note: NO_KEY };
  }
  const landing = text.match(/^#M1BPRG\/DT([A-Z]{4}),(\w+),\d+,(\d{4})/);
  if (landing) return { title: `Heading for ${place(landing[1])}, runway ${landing[2]}`, facts: [{ label: 'Time given', value: `${clock(landing[3])} UTC` }] };
  if (text.startsWith('#M1BREQ')) {
    const points = text.match(/:([^/]+)\//)?.[1].split('.').filter((p) => /^[A-Z]{3,5}$/.test(p));
    return { title: 'Asked for data along its route', facts: points?.length ? [{ label: 'Route points', value: [...new Set(points)].join(' ') }] : [] };
  }
  if (text.startsWith('#M1BFLOW')) return { title: 'Engine readings', facts };
  if (text.startsWith('#M1B')) return { title: 'Flight plan data', facts, note: NO_KEY };
  if (text.startsWith('#')) return { title: 'Aircraft system numbers', facts, note: NO_KEY };

  if (/\bFLT \d+ [A-Z]{3}-[A-Z]{3}\b/.test(text)) {
    const due = text.match(/SKD ARR (\d{4})L/);
    const late = text.match(/PLUS (\d+) (\d{4})L/);
    return {
      title: late ? `Flight schedule: ${+late[1]} min late` : 'Flight schedule',
      facts: [...facts, ...(due ? [{ label: 'Due', value: `${clock(due[1])} local` }] : []), ...(late ? [{ label: 'Now', value: `${clock(late[2])} local` }] : [])],
    };
  }
  if (/DEPMSG/.test(text)) {
    const aboard = text.match(/SOB\/ *(\d+)/);
    return { title: 'Departure message', facts: [...facts, ...(aboard ? [{ label: 'People aboard', value: String(+aboard[1]) }] : [])] };
  }
  const about = text.match(/^OS ([A-Z]{4}) /);
  if (about) return { title: `Airline message about ${place(about[1])}`, facts };
  // the share of punctuation tells compressed or coded text from words
  if ((text.match(/[^A-Za-z0-9\s,./:-]/g)?.length ?? 0) > text.length / 10) return { title: 'Coded data', facts, note: 'Compressed or coded by the airline. Nothing here can be read.' };
  return { title: (m.label === 'H1' ? '' : labelName(m.label)) || 'Airline message', facts, note: NO_KEY };
}

export function messageTitle(m: { label: string; text: string }, known: Airport[] = []): string {
  return messageReading(m, known).title;
}

export interface Talk {
  airport: Airport;
  channel: AirportChannel;
  /** "Miami Approach". */
  name: string;
  why: string;
  /** the whole airport: the radio moves to whichever channel in the capture is busy */
  follow?: boolean;
}

const KIND_WORD: Record<string, string> = { TWR: 'Tower', GND: 'Ground', APP: 'Approach', DEP: 'Departure', 'A/D': 'Approach', CTAF: 'traffic channel', UNIC: 'traffic channel', LOW: 'Low sectors', HIGH: 'High sectors', 'LOW/HIGH': 'All heights', 'ULTRA-HIGH': 'Very high', ATIS: 'Information', AWOS: 'Weather', ASOS: 'Weather', CLD: 'Clearance', RMP: 'Ramp' };
/** A recording that plays without stop: never a channel to follow, it would never go quiet. */
export const BROADCAST = new Set(['ATIS', 'AWOS', 'ASOS']);
const titleCase = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

/**
 * A tower, ground, traffic, clearance, ramp or weather channel is the airport's own, so it carries the airport's name: three airports in the
 * city of Miami all read "Miami Tower" before 2026-11-05. "MIAMI APP" names who answers on a Fort Lauderdale
 * approach channel; a bare "APP" says nothing, so the city does.
 */
function talkName(a: Airport, c: AirportChannel): string {
  const word = KIND_WORD[c.kind] ?? c.kind;
  if (['TWR', 'GND', 'CTAF', 'UNIC', 'CLD', 'RMP'].includes(c.kind) || BROADCAST.has(c.kind)) return `${airportShort(a)} ${word}`;
  const said = c.name.match(/^([A-Z][A-Z .'-]*?)\s+(APP|DEP|A\/D|APP\/DEP)\b/);
  return `${said ? titleCase(said[1]) : a.city || a.name} ${word}`;
}
/** "Miami International", "Miami-Opa Locka Executive": the list's name without the word every airport shares. */
export const airportShort = (a: Airport) => a.name.replace(/\s+(airport|airfield|air field|aerodrome|airpark)$/i, '') || a.city;

/** What the radio has heard on the channel: a call is the squelch opening. */
export interface Hearing {
  talking: boolean;
  calls: number;
  lastAt: number | null;
}
/** One line under the channel's name, honest about silence: a tower is quiet most of the time. */
export function hearingSay(h: Hearing, nowMs: number): string {
  if (h.talking) return 'Someone is talking now';
  if (!h.calls || h.lastAt === null) return 'Quiet so far';
  // no seconds: they would tick on screen
  const min = Math.round((nowMs - h.lastAt) / 60_000);
  const ago = min < 1 ? 'just now' : `${min} min ago`;
  return `${h.calls} ${h.calls === 1 ? 'call' : 'calls'} heard, the last ${ago}`;
}

/** Above this planes talk to the en-route centre; which sector is not in any list, so the nearest site's channels are offered whole. */
const TOO_HIGH_FT = 18000;
/** From here up the centre's high sectors; the FAA's split at FL240. */
const HIGH_FT = 24000;
/** A centre site further than this is not the one talking to the plane. */
const CENTER_KM = 400;
/** Low and this close is the tower's. */
const TOWER_KM = 12;
const TOWER_FT = 2500;
/** Airports past this are not who a plane is talking to. */
const NEAR_KM = 90;
const BIG_PLANE = /large|heavy|high.?vortex/i;

/** A guess: planes do not broadcast who they talk to. Null when there is nothing honest to say. */
export function talkGuess(a: Aircraft, airports: Airport[], to: string | null): Talk | null {
  if (a.lat === null || a.lon === null) return null;
  const at = { lat: a.lat, lon: a.lon };
  const ft = a.alt_ft ?? 0;
  const km = (x: Airport) => kmBetween(at, { lat: x.lat, lon: x.lon });
  if (ft > TOO_HIGH_FT) return centerGuess(a, airports.filter((x) => x.size === 'C' && km(x) < CENTER_KM).sort((x, y) => km(x) - km(y))[0], ft);
  const big = BIG_PLANE.test(a.category ?? '');
  const candidates = airports.filter((x) => x.size !== 'C' && km(x) < NEAR_KM && x.channels.length && (!big || x.size !== 'S'));
  const dest = to ? candidates.find((x) => x.ident === to || x.iata === to) : undefined;
  const home = dest ?? candidates.slice().sort((x, y) => (big ? rank(x) - rank(y) : 0) || km(x) - km(y))[0];
  if (!home) return null;
  const climbing = (a.vrate_fpm ?? 0) > 200;
  const place = home.city || home.name;
  const wants: [string, string][] =
    a.on_ground ? [['GND', `On the ground at ${place}`]]
    : ft < TOWER_FT && km(home) < TOWER_KM ? [['TWR', `Low and close to ${place}`], ['CTAF', `Low and close to ${place}`], ['UNIC', `Low and close to ${place}`]]
    : climbing ? [['DEP', `Climbing away from ${place}`], ['A/D', `Climbing away from ${place}`], ['APP', `Climbing away from ${place}`]]
    : [['APP', dest ? `Its message says it is flying to ${place}` : `Nearing ${place}`], ['A/D', dest ? `Its message says it is flying to ${place}` : `Nearing ${place}`], ['TWR', `Close to ${place}`], ['CTAF', `Close to ${place}`]];
  for (const [kind, why] of wants) {
    const channel = home.channels.find((c) => c.kind === kind);
    if (channel) return { airport: home, channel, name: talkName(home, channel), why };
  }
  return null;
}
const rank = (x: Airport) => (x.size === 'L' ? 0 : x.size === 'M' ? 1 : 2);
/** A high plane: the centre through its nearest site, the sectors for its height first; the radio follows the busy one. */
function centerGuess(a: Aircraft, site: Airport | undefined, ft: number): Talk | null {
  if (!site) return null;
  const high = ft >= HIGH_FT;
  const fits = (c: AirportChannel) => c.kind === 'LOW/HIGH' || (high ? c.kind === 'HIGH' || c.kind === 'ULTRA-HIGH' : c.kind === 'LOW');
  const first = site.channels.find(fits) ?? site.channels[0];
  if (!first) return null;
  const centre = first.name;
  return { airport: site, channel: first, name: `${centre} Center`, why: `Above ${unit.height(TOO_HIGH_FT)} planes talk to ${centre} Center; its ${site.city} site is the nearest, and the radio plays whichever of its channels is busy`, follow: true };
}

/** ", by its Grand Turk antenna": a centre is heard through a radio site far from its controllers; an airport adds nothing. */
export function antennaSay(t: Talk): string {
  // the FAA letters sites that share a town: "El Paso/A/"
  return t.airport.size === 'C' && t.airport.city ? `, by its ${t.airport.city.replace(/\/[A-Z]\/?$/, '')} antenna` : '';
}

/** Airports worth drawing at this map size: small fields only once zoomed in. */
export function airportsFor(airports: Airport[], halfKm: number): Airport[] {
  const sizes = halfKm <= 60 ? 'LMS' : halfKm <= 150 ? 'LM' : 'L';
  return airports.filter((a) => sizes.includes(a.size));
}

export interface AirportPin { id: string; label: string; name: string; x: number; y: number; big: boolean; hit: boolean; busy?: boolean }
/** The airports to draw on a map with this middle and view, in km from `centre`. */
export function airportPins(airports: Airport[], centre: { lat: number; lon: number }, view: { x: number; y: number; halfKm: number }): AirportPin[] {
  const reach = view.halfKm * 2;
  return airportsFor(airports, view.halfKm)
    .map((a) => {
      const [x, y] = toKm(centre, a.lon, a.lat);
      return { id: a.ident, label: airportLabel(a), name: a.name, x, y, big: a.size === 'L', hit: false };
    })
    .filter((p) => Math.abs(p.x - view.x) < reach && Math.abs(p.y - view.y) < reach);
}

/** "St. Louis → Fort Lauderdale" with the airports' cities, or their codes when unknown. */
export function routeText(r: { from: string; to: string }, known: Airport[]): string {
  const city = (c: string) => {
    const a = known.find((x) => x.ident === c || x.iata === c);
    return a?.city || a?.name || c;
  };
  return `${city(r.from)} → ${city(r.to)}`;
}

/** This near an airport, climbing or descending says more than the heading. */
const TERMINAL_KM = 100;
/** A plane this much off the straight line between two airports is not flying between them. */
const detourKm = (legKm: number) => 100 + legKm * 0.1;

/**
 * The leg of a flight's usual airports this plane is on, by where it is and where it heads; null when none fits. Lists of
 * routes go out of date (one had Condor 144 in Kosovo while it left the Caribbean, 2026-12-27), so a route is never shown unchecked.
 */
export function usualLeg(codes: string[], known: Airport[], a: Aircraft): { from: string; to: string } | null {
  if (a.lat === null || a.lon === null || a.on_ground) return null;
  const at = { lat: a.lat, lon: a.lon };
  const fits: { from: string; to: string; detour: number }[] = [];
  for (let i = 1; i < codes.length; i++) {
    const [from, to] = [codes[i - 1], codes[i]].map((c) => known.find((k) => k.ident === c));
    if (!from || !to || from === to) continue;
    const [gone, left, leg] = [kmBetween(from, at), kmBetween(at, to), kmBetween(from, to)];
    const detour = gone + left - leg;
    if (detour > detourKm(leg)) continue;
    if (Math.min(gone, left) < TERMINAL_KM) {
      if (gone < left ? (a.vrate_fpm ?? 0) < -300 : (a.vrate_fpm ?? 0) > 300) continue;
    } else {
      if (a.heading_deg === null) continue;
      const off = Math.abs(((a.heading_deg - bearing(at, to) + 540) % 360) - 180);
      if (off > 75) continue;
    }
    fits.push({ from: from.ident, to: to.ident, detour });
  }
  fits.sort((x, y) => x.detour - y.detour);
  return fits.length ? { from: fits[0].from, to: fits[0].to } : null;
}

/**
 * Public pages about one aircraft. FlightAware opens the flight, with where it is going: by callsign, or by tail when
 * none was heard. A US tail starts with N and has an FAA record.
 */
export function lookupLinks(icao: string, callsign: string | null | undefined, registration: string | null | undefined): { label: string; url: string }[] {
  const reg = registration ?? '';
  const flight = callsign || reg;
  return [
    ...(flight ? [{ label: 'FlightAware', url: `https://www.flightaware.com/live/flight/${encodeURIComponent(flight)}` }] : []),
    ...(/^N[0-9]/.test(reg) ? [{ label: 'FAA record', url: `https://registry.faa.gov/AircraftInquiry/Search/NNumberResult?nNumberTxt=${encodeURIComponent(reg)}` }] : []),
    { label: 'Live map', url: `https://globe.adsbexchange.com/?icao=${icao.toLowerCase()}` },
  ];
}

/** What a big airport is called on the map: its city, which a newcomer knows, with the code a pilot says. */
export function airportLabel(a: Airport): string {
  const code = a.iata || a.ident;
  return a.size === 'L' && a.city ? `${a.city} · ${code}` : code;
}

export type LabelSide = 'right' | 'left' | 'above' | 'below' | 'right-above' | 'right-below' | 'left-above' | 'left-below';
interface LabelItem {
  id: string;
  x: number;
  y: number;
  text: string;
  /** the symbol's radius on screen, in pixels: the label keeps clear of it, and so does every other label */
  r?: number;
  /** text already on the map with its top left corner at x, y: labels keep clear of it, and it gets no entry */
  fixed?: boolean;
}

/**
 * Where each label fits without covering a symbol or another label, first come first placed, so put what matters
 * first. Sizes are in the caller's units per on-screen pixel. A label with no room gets no entry; its plane still has
 * its arrow and its row. `crossed` tells whether a coast goes through a box: a label takes a side without one if it can,
 * and is never lost to it.
 */
export function placeLabels(items: LabelItem[], unit: number, charPx = 6.2, heightPx = 13, offsetPx = 9, crossed?: (box: [number, number, number, number]) => boolean): Map<string, { side: LabelSide; x: number; y: number }> {
  const out = new Map<string, { side: LabelSide; x: number; y: number }>();
  const taken: [number, number, number, number][] = [];
  const hits = (b: [number, number, number, number]) => taken.some((t) => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1]);
  const h = heightPx * unit;
  // every symbol and every fixed text is in the way before any label goes down
  for (const it of items) {
    if (it.fixed) taken.push([it.x, it.y, it.x + it.text.length * charPx * unit, it.y + h]);
    else if (it.r) taken.push([it.x - it.r * unit, it.y - it.r * unit, it.x + it.r * unit, it.y + it.r * unit]);
  }
  for (const it of items) {
    // no text: in the way of the others, with nothing of its own to place
    if (it.fixed || !it.text) continue;
    const w = it.text.length * charPx * unit;
    const off = (it.r ? it.r + 2 : offsetPx) * unit;
    const d = off;
    const tries: [LabelSide, number, number][] = [
      ['right', it.x + off, it.y - h / 2],
      ['left', it.x - off - w, it.y - h / 2],
      ['above', it.x - w / 2, it.y - off - h],
      ['below', it.x - w / 2, it.y + off],
      ['right-above', it.x + d, it.y - d - h],
      ['right-below', it.x + d, it.y + d],
      ['left-above', it.x - d - w, it.y - d - h],
      ['left-below', it.x - d - w, it.y + d],
    ];
    const free = tries.map(([side, x, y]) => ({ side, x, y, box: [x, y, x + w, y + h] as [number, number, number, number] })).filter((t) => !hits(t.box));
    const best = (crossed && free.find((t) => !crossed(t.box))) ?? free[0];
    if (!best) continue;
    taken.push(best.box);
    out.set(it.id, { side: best.side, x: best.x, y: best.y + h * 0.78 });
  }
  return out;
}

// ── the airport's channels: which fit the radio, which are busy, which have given calls ──

/** A carrier this close to a channel is the channel: AM voice is about 6 kHz wide, channels 25 kHz apart. */
export const CHANNEL_TOL_HZ = 8_000;
/** What to keep in the capture when the airport's channels do not all fit: a tower and an approach before ground. */
const KIND_WEIGHT: Record<string, number> = { TWR: 3, APP: 3, 'A/D': 3, DEP: 2, CTAF: 2, GND: 1, UNIC: 1, HIGH: 2, LOW: 2, 'LOW/HIGH': 2, 'ULTRA-HIGH': 1 };
const weight = (c: AirportChannel) => KIND_WEIGHT[c.kind] ?? 0;
export const channelKey = (c: AirportChannel) => c.mhz.toFixed(3);

export const busyAt = (mhz: number, signals: { hz: number }[]) => signals.some((s) => Math.abs(s.hz - mhz * 1e6) <= CHANNEL_TOL_HZ);

/** The channels one capture holds at once, the window worth the most; Miami's tower, departure and approach span more than it. */
export function airportWindow(a: Airport, halfHz: number): AirportChannel[] {
  const by = a.channels.filter((c) => !BROADCAST.has(c.kind)).sort((x, y) => x.mhz - y.mhz);
  let best: AirportChannel[] = [];
  let bestWeight = -1;
  for (let i = 0; i < by.length; i++) {
    const w = by.filter((c) => c.mhz >= by[i].mhz && c.mhz * 1e6 <= by[i].mhz * 1e6 + 2 * halfHz);
    const sum = w.reduce((s, c) => s + weight(c), 0);
    if (sum > bestWeight) { best = w; bestWeight = sum; }
  }
  return best.slice().sort((x, y) => weight(y) - weight(x) || x.mhz - y.mhz);
}

export interface CallLog { calls: number; lastAt: number }
/** One more call for every channel that just went busy. The same object back when nothing changed. */
export function countCalls(log: Record<string, CallLog>, busyNow: string[], wasBusy: Set<string>, now: number): Record<string, CallLog> {
  const fresh = busyNow.filter((k) => !wasBusy.has(k));
  if (!fresh.length) return log;
  const next = { ...log };
  for (const k of fresh) next[k] = { calls: (log[k]?.calls ?? 0) + 1, lastAt: now };
  return next;
}

export interface ChannelRow {
  channel: AirportChannel;
  /** "Tower", "Approach" */
  word: string;
  /** the radio can hear it where it sits now */
  inReach: boolean;
  busy: boolean;
  calls: number;
  lastAt: number | null;
}
/** The airport's channels as the card shows them: the useful ones first, each with its light and its count. */
export function channelRows(a: Airport, capture: { center: number; half: number } | null, signals: { hz: number }[], log: Record<string, CallLog>): ChannelRow[] {
  const inReach = (c: AirportChannel) => !!capture && Math.abs(c.mhz * 1e6 - capture.center) <= capture.half;
  return a.channels
    .slice()
    .sort((x, y) => weight(y) - weight(x) || x.mhz - y.mhz)
    .map((c) => ({ channel: c, word: KIND_WORD[c.kind] ?? c.kind, inReach: inReach(c), busy: inReach(c) && busyAt(c.mhz, signals), calls: log[channelKey(c)]?.calls ?? 0, lastAt: log[channelKey(c)]?.lastAt ?? null }));
}

/** Hearing the airport: when the tuned channel is quiet and another in the window is busy, that one. Null to stay. */
export function followChannel(tuned: AirportChannel, window: AirportChannel[], signals: { hz: number }[], tunedTalking: boolean): AirportChannel | null {
  if (tunedTalking) return null;
  return window.find((c) => c.mhz !== tuned.mhz && busyAt(c.mhz, signals)) ?? null;
}

/** Listening to an airport, not one channel: the strip's name and why. */
export function airportTalk(a: Airport, halfHz: number): Talk | null {
  const w = airportWindow(a, halfHz);
  if (!w.length) return null;
  const words = w.map((c) => (KIND_WORD[c.kind] ?? c.kind).toLowerCase());
  const out = a.channels.filter((c) => !w.includes(c) && !BROADCAST.has(c.kind)).map((c) => (KIND_WORD[c.kind] ?? c.kind).toLowerCase());
  const list = (xs: string[]) => xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0];
  const why = `Whichever of its channels is busy: ${list(words)} fit the radio at once${out.length ? `; ${list(out)} ${out.length > 1 ? 'are' : 'is'} out of its reach from here` : ''}`;
  return { airport: a, channel: w[0], name: a.size === 'C' ? a.name : `${airportShort(a)} airport`, why, follow: true };
}

/** Where the channels every airfield shares come from: the FCC's aviation frequency table. */
export const COMMON_SOURCE = 'https://www.law.cornell.edu/cfr/text/47/87.187';
/**
 * The channels every US airfield shares, as a fixed board like CB's: 47 CFR 87.187 (k) guard, (f) search and rescue,
 * (j) plane to plane, (y)(3) unicom, (y)(5) 122.9 as the traffic channel. Unicoms are 122.7–123.075, one capture.
 */
export const COMMON_CHANNELS: { name: string; channels: AirportChannel[] }[] = [
  { name: 'Emergency and rescue', channels: [{ kind: 'GUARD', mhz: 121.5, name: 'Emergency guard' }, { kind: 'SAR', mhz: 123.1, name: 'Search and rescue' }] },
  { name: 'Plane to plane', channels: [{ kind: 'AIR', mhz: 122.75, name: 'Planes' }, { kind: 'AIR', mhz: 123.025, name: 'Helicopters' }] },
  {
    name: 'Airfields without a tower',
    channels: [122.7, 122.725, 122.8, 122.9, 122.95, 122.975, 123.0, 123.05, 123.075].map((mhz) => ({ kind: 'UNIC', mhz, name: mhz === 122.9 ? 'Traffic, no unicom' : 'Unicom' })),
  },
];
/** The board as one airport, so its channels light and count like an airport's. */
export const EVERY_AIRFIELD: Airport = { ident: '*every', iata: '', size: 'S', lat: 0, lon: 0, name: 'Every airfield', city: '', channels: COMMON_CHANNELS.flatMap((s) => s.channels) };

/** How far the Channels tab lists airports and centre sites. */
export const NEAR_LIST_KM = 80;
/** Airports and centre sites with channels within `km`, nearest first. */
export function nearYou(airports: Airport[], at: { lat: number; lon: number } | null, km = NEAR_LIST_KM): { a: Airport; km: number }[] {
  if (!at) return [];
  return airports
    .filter((a) => a.channels.length)
    .map((a) => ({ a, km: kmBetween(at, a) }))
    .filter((n) => n.km <= km)
    .sort((x, y) => x.km - y.km);
}
