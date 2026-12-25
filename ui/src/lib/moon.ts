// Where the moon stands and how much of it is lit, for shadows at night (`lib/shadow.ts`, #125). The Astronomical
// Almanac's low-precision formulas for its longitude and latitude, good to about a third of a degree.
import { daysAt, inSky, sunLongitude, type InSky } from './sun';

const RAD = Math.PI / 180;
/** The moon is so near that from the ground it stands lower than from the earth's middle, by up to this, degrees. */
const PARALLAX = 0.95;

export function moonAt(lat: number, lon: number, ms: number): InSky & { lit: number } {
  const d = daysAt(ms);
  const t = d / 36525;
  const sin = (at: number, rate: number) => Math.sin((at + rate * t) * RAD);
  const l =
    218.32 + 481267.881 * t + 6.29 * sin(135, 477198.87) - 1.27 * sin(259.3, -413335.36) + 0.66 * sin(235.7, 890534.22) +
    0.21 * sin(269.9, 954397.74) - 0.19 * sin(357.5, 35999.05) - 0.11 * sin(186.5, 966404.03);
  const b = 5.13 * sin(93.3, 483202.02) + 0.28 * sin(228.2, 960400.89) - 0.28 * sin(318.3, 6003.15) - 0.17 * sin(217.6, -407332.21);
  const { altitude, bearing } = inSky(l, b, lat, lon, d);
  // 0 beside the sun, 1 across the sky from it
  const lit = (1 - Math.cos(b * RAD) * Math.cos((l - sunLongitude(d)) * RAD)) / 2;
  return { altitude: altitude - PARALLAX * Math.cos(altitude * RAD), bearing, lit };
}
