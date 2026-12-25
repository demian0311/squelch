// Where the sun stands, for the shadows on the maps (`lib/shadow.ts`) and AM's day and night: stations change power at local sunrise and sunset, and after dark the
// clear channels come in off the sky from far away. The usual low-precision formulas (the US Naval Observatory's
// "approximate solar coordinates"), good to about a tenth of a degree: minutes at the horizon, which is all this needs.

const RAD = Math.PI / 180;
/** The sun's centre this far below the horizon is sunset: its radius plus the air's bending. */
export const SUNSET_DEG = -0.833;

/** The sun's height above the horizon and its compass direction at a place and time, degrees. */
export function sunAt(lat: number, lon: number, ms: number): { altitude: number; bearing: number } {
  const d = ms / 86_400_000 + 2440587.5 - 2451545.0;
  const g = (357.529 + 0.98560028 * d) * RAD;
  const q = 280.459 + 0.98564736 * d;
  const l = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const e = (23.439 - 0.00000036 * d) * RAD;
  const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l));
  const dec = Math.asin(Math.sin(e) * Math.sin(l));
  const gmst = (18.697374558 + 24.06570982441908 * d) * 15 * RAD;
  const h = gmst + lon * RAD - ra;
  const altitude = Math.asin(Math.sin(lat * RAD) * Math.sin(dec) + Math.cos(lat * RAD) * Math.cos(dec) * Math.cos(h)) / RAD;
  const bearing = Math.atan2(-Math.cos(dec) * Math.sin(h), Math.sin(dec) * Math.cos(lat * RAD) - Math.cos(dec) * Math.sin(lat * RAD) * Math.cos(h)) / RAD;
  return { altitude, bearing: (bearing + 360) % 360 };
}

export const sunAltitude = (lat: number, lon: number, ms: number) => sunAt(lat, lon, ms).altitude;

/** After sunset and before sunrise where you are. */
export const isDark = (lat: number, lon: number, ms: number) => sunAltitude(lat, lon, ms) < SUNSET_DEG;
