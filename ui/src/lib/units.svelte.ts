// The units every screen speaks, chosen in Settings → Display. The engine and all sums stay in their own units (km, knots,
// feet); only these functions turn a number into words. They read `units.now`, so a page that prints one follows the choice.
export type Units = 'miles' | 'kilometres' | 'nautical';
export const UNITS: [Units, string, string][] = [
  ['miles', 'Miles', 'Miles, mph and feet'],
  ['kilometres', 'Kilometres', 'Kilometres, km/h and metres'],
  ['nautical', 'Nautical', 'Nautical miles, knots and feet'],
];
export const DEFAULT_UNITS: Units = 'miles';
/** What settings.toml says, or the default for a word that is none of them. */
export const readUnits = (u: string | null | undefined): Units => UNITS.find(([v]) => v === u)?.[0] ?? DEFAULT_UNITS;

class Chosen {
  now = $state<Units>(DEFAULT_UNITS);
}
export const units = new Chosen();

export const KM_PER_NM = 1.852;
export const KM_PER_MI = 1.609344;
const M_PER_FT = 0.3048;
const KN_PER_MS = 3600 / 1000 / KM_PER_NM;
const FPM_PER_MS = 60 / M_PER_FT;
const MM_PER_IN = 25.4;

const FAR: Record<Units, { km: number; word: string; name: string }> = {
  miles: { km: KM_PER_MI, word: 'mi', name: 'miles' },
  kilometres: { km: 1, word: 'km', name: 'kilometres' },
  nautical: { km: KM_PER_NM, word: 'nm', name: 'nautical miles' },
};
const SPEED: Record<Units, { perKn: number; word: string }> = {
  miles: { perKn: KM_PER_NM / KM_PER_MI, word: 'mph' },
  kilometres: { perKn: KM_PER_NM, word: 'km/h' },
  nautical: { perKn: 1, word: 'kn' },
};
/** Nearer than this many miles, miles say nothing: feet. */
const LEAST_MI = 0.1;
const isMetric = () => units.now === 'kilometres';
const whole = (n: number) => Math.round(n).toLocaleString('en-US');
const tenth = (n: number) => (n < 9.95 ? n.toFixed(1) : whole(n));

/** One of the chosen distance unit, in km. */
export const kmPerUnit = (): number => FAR[units.now].km;
/** "miles", for a sentence. */
export const farName = (): string => FAR[units.now].name;
/** "2.8 mi", "14 mi", and "300 ft" or "450 m" close by. */
export function far(km: number): string {
  const { km: per, word } = FAR[units.now];
  if (isMetric()) return km < 0.995 ? `${Math.round(km * 100) * 10} m` : `${tenth(km)} km`;
  const n = km / per;
  return n < LEAST_MI ? `${whole(Math.round((km * 1000) / M_PER_FT / 10) * 10)} ft` : `${tenth(n)} ${word}`;
}
/** "within 3.5 mi": rounded up, it is no farther than this. */
export function within(km: number): string {
  const { km: per, word } = FAR[units.now];
  const n = km / per;
  return `within ${n < 10 ? (Math.ceil(n * 10 - 1e-6) / 10).toFixed(1) : whole(Math.ceil(n))} ${word}`;
}
/** From knots: "16 mph", "5.8 mph". */
export const speed = (kn: number): string => `${tenth(kn * SPEED[units.now].perKn)} ${SPEED[units.now].word}`;
/** From knots, no tenths: "9 mph". */
export const speedWhole = (kn: number): string => `${whole(kn * SPEED[units.now].perKn)} ${SPEED[units.now].word}`;
export const speedMs = (ms: number): string => speedWhole(ms * KN_PER_MS);
export const speedMph = (mph: number): string => speedWhole((mph * KM_PER_MI) / KM_PER_NM);

/** The unit a height is in. */
export const heightUnit = (): string => (isMetric() ? 'm' : 'ft');
/** From feet: "25,250 ft", "7,700 m". */
export const height = (ft: number): string => (isMetric() ? `${whole(Math.round((ft * M_PER_FT) / 10) * 10)} m` : `${whole(ft)} ft`);
/** The edge of a height band, without its unit: "5,000", "1,500". */
export const heightEdge = (ft: number): string => (isMetric() ? whole(Math.round((ft * M_PER_FT) / 100) * 100) : whole(ft));
/** A balloon's height, from metres: "12.3 km", "40,400 ft". */
export const highUp = (m: number): string => (isMetric() ? `${(m / 1000).toFixed(1)} km` : `${whole(Math.round(m / M_PER_FT / 100) * 100)} ft`);
/** A climb or descent, from feet a minute, without its direction: "1,216 ft/min", "6.2 m/s". */
export const climbRate = (fpm: number): string => (isMetric() ? `${(Math.abs(fpm) / FPM_PER_MS).toFixed(1)} m/s` : `${whole(Math.abs(fpm))} ft/min`);
export const climbMs = (ms: number): string => climbRate(isMetric() ? ms * FPM_PER_MS : Math.round((ms * FPM_PER_MS) / 10) * 10);

/** A ship's size, from metres: "362 m", "1,188 ft", "1,188 × 154 ft". */
export const size = (...m: number[]): string => `${m.map((x) => whole(isMetric() ? x : x / M_PER_FT)).join(' × ')} ${heightUnit()}`;
/** A ship's draught, from metres. */
export const depth = (m: number): string => (isMetric() ? `${m.toFixed(1)} m` : `${whole(m / M_PER_FT)} ft`);

export const temperature = (f: number): string => (isMetric() ? `${Math.round(((f - 32) * 5) / 9)} °C` : `${Math.round(f)} °F`);
export const rain = (inches: number): string => (isMetric() ? `${(inches * MM_PER_IN).toFixed(1)} mm` : `${inches.toFixed(2)} in`);
