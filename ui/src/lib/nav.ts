// How the app is moved around: what each band is for in plain words, and the order the band list shows.
import type { Band, BandPlan, Unheard } from './api';

/** What a band is for, said for someone who has never used a radio. The band list's second line; MHz go in the tooltip. */
const BLURB: Record<string, string> = {
  fm: 'Music, news and sport',
  am: 'Talk, news and sport',
  sw: 'Stations from abroad',
  air: 'Planes, map and pilots',
  mil: 'Military pilots',
  wx: 'Weather forecasts',
  marine: 'Boats and harbours',
  cb: 'Truckers on the road',
  walkie: 'Family radios',
  murs: 'Shop and farm radios',
  rail: 'Railroad crews',
  ps700: 'Police, fire, ambulance',
  ps800: 'Police, fire, ambulance',
  psvhf: 'Fire and ambulance',
  psuhf: 'Fire and ambulance',
  '80m': 'Hams nearby, at night',
  '60m': 'Hams nearby',
  '40m': 'Hams across the country',
  '30m': 'Morse and data, worldwide',
  '20m': 'Hams around the world',
  '10m': 'Hams worldwide, by day',
  '6m': 'Hams, sometimes far away',
  '2m': 'Local ham repeaters',
  '125': 'Local ham repeaters',
  '70cm': 'Local ham repeaters',
  '33cm': 'Ham, little used',
  '23cm': 'Ham, little used',
  adsb: 'Planes on a map',
  acars: 'Text messages from planes',
  sonde: 'Weather balloons',
  ism315: 'Key fobs and sensors',
  ism433: 'Weather sensors',
  ism915: 'Meters, smart devices',
  iss: 'Astronauts overhead',
};

/** The band list's second line: a plain purpose when one is known, else the band's own `sub`, else its range. */
export function bandBlurb(b: Band): string {
  return BLURB[b.id] ?? b.sub ?? bandRange(b);
}

export function bandRange(b: Band): string {
  const f = (v: number) => (v >= 100 ? v.toFixed(0) : v.toFixed(v % 1 === 0 ? 0 : 2));
  return `${f(b.low_mhz)}–${f(b.high_mhz)} MHz`;
}

/** Groups in plan order, each with its bands; ham bands go lowest frequency first, since a user file appends new ones at the end. */
export function railGroups(plan: BandPlan): { id: string; name: string; bands: Band[] }[] {
  return plan.groups
    .map((g) => {
      const bands = plan.bands.filter((b) => b.group === g.id);
      if (g.id === 'ham') bands.sort((a, b) => a.low_mhz - b.low_mhz);
      return { id: g.id, name: g.name, bands };
    })
    .filter((g) => g.bands.length);
}

/**
 * Takes the bands the antenna can't hear out of their groups, unless `unheard` is `show`.
 * `keep` (the current band) stays where it is; a group left empty goes.
 */
export function splitUnheard<T extends { band: Band }>(
  groups: { id: string; name: string; bands: T[] }[],
  cant: (b: Band) => boolean,
  unheard: Unheard,
  keep: string | null,
): { groups: { id: string; name: string; bands: T[] }[]; away: T[] } {
  if (unheard === 'show') return { groups, away: [] };
  const away: T[] = [];
  const out = groups
    .map((g) => ({ ...g, bands: g.bands.filter((x) => (cant(x.band) && x.band.id !== keep ? (away.push(x), false) : true)) }))
    .filter((g) => g.bands.length);
  return { groups: out, away };
}

/** What the top bar says is going on. With nothing to name, the state line's first part is the headline, so the screen's name is never said twice. */
export function headline(name: string | null | undefined, state: string): { title: string; sub: string } {
  if (name) return { title: name, sub: state };
  const at = state.indexOf(' · ');
  if (at < 0) return { title: state, sub: '' };
  const sub = state.slice(at + 3);
  return { title: state.slice(0, at), sub: sub[0].toUpperCase() + sub.slice(1) };
}

/** A band's own view, beside the radio: what its first tab is called. */
export type BandScreen = { name: string; icon: string };

export type SettingsSection = 'radio' | 'location' | 'display' | 'keys' | 'files';
/** The sections of Settings, with their names and icons; a new setting goes in one of them. */
export const SETTINGS_SECTIONS: [SettingsSection, string, string][] = [
  ['radio', 'Radio', 'tower'],
  ['location', 'Location', 'pin'],
  ['display', 'Display', 'sun'],
  ['keys', 'Keys', 'key'],
  ['files', 'Files', 'note'],
];
/** The section remembered in state.json, or the first when the file holds something else. */
export const settingsSection = (v: unknown): SettingsSection => SETTINGS_SECTIONS.find(([id]) => id === v)?.[0] ?? 'radio';
