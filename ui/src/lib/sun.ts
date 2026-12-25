// Where the sun stands, for the shadows on the maps (`lib/shadow.ts`) and for AM's day and night: stations change power
// at local sunrise and sunset, and after dark the clear channels come in off the sky from far away. The usual
// low-precision formulas (the US Naval Observatory's "approximate solar coordinates"), good to about a tenth of a
// degree: minutes at the horizon, which is all this needs.

const RAD = Math.PI / 180;
/** The sun's centre this far below the horizon is sunset: its radius plus the air's bending. */
export const SUNSET_DEG = -0.833;

/** Days since noon UTC on 1 January 2000, which the formulas count from. */
export const daysAt = (ms: number) => ms / 86_400_000 + 2440587.5 - 2451545.0;

export interface InSky {
  /** height above the horizon, degrees */
  altitude: number;
  /** compass direction, degrees */
  bearing: number;
}
/** Where a point of the sky stands at a place: `l` and `b` its longitude and latitude along the sun's path, degrees. */
export function inSky(l: number, b: number, lat: number, lon: number, d: number): InSky {
  const e = (23.439 - 0.00000036 * d) * RAD;
  const [sl, cl, sb, cb] = [Math.sin(l * RAD), Math.cos(l * RAD), Math.sin(b * RAD), Math.cos(b * RAD)];
  const ra = Math.atan2(Math.cos(e) * cb * sl - Math.sin(e) * sb, cb * cl);
  const dec = Math.asin(Math.sin(e) * cb * sl + Math.cos(e) * sb);
  const gmst = (18.697374558 + 24.06570982441908 * d) * 15 * RAD;
  const h = gmst + lon * RAD - ra;
  const altitude = Math.asin(Math.sin(lat * RAD) * Math.sin(dec) + Math.cos(lat * RAD) * Math.cos(dec) * Math.cos(h)) / RAD;
  const bearing = Math.atan2(-Math.cos(dec) * Math.sin(h), Math.sin(dec) * Math.cos(lat * RAD) - Math.cos(dec) * Math.sin(lat * RAD) * Math.cos(h)) / RAD;
  return { altitude, bearing: (bearing + 360) % 360 };
}

/** The sun's longitude along its path, degrees. */
export function sunLongitude(d: number): number {
  const g = (357.529 + 0.98560028 * d) * RAD;
  return 280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g);
}
export function sunAt(lat: number, lon: number, ms: number): InSky {
  const d = daysAt(ms);
  return inSky(sunLongitude(d), 0, lat, lon, d);
}

export const sunAltitude = (lat: number, lon: number, ms: number) => sunAt(lat, lon, ms).altitude;

/** After sunset and before sunrise where you are. */
export const isDark = (lat: number, lon: number, ms: number) => sunAltitude(lat, lon, ms) < SUNSET_DEG;
