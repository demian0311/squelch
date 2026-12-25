import { describe, expect, it } from 'vitest';
import { moonAt } from './moon';

// place, time, then the moon's height, direction and lit share from the astronomy-engine library (2026-12-25)
const SEEN = [
  [-33.9, -179.98, '2029-07-13T01:41:15.977Z', 39.71, 351.94, 0.024],
  [39.7, 82.57, '2028-01-16T19:12:02.248Z', 24.25, 119.66, 0.719],
  [51.5, 71.3, '2026-03-17T10:36:48.229Z', 5.26, 246.33, 0.032],
  [64.1, 66.21, '2027-10-18T01:17:39.352Z', 32.9, 254.24, 0.931],
  [39.7, 152.34, '2028-08-21T21:38:54.558Z', 5.61, 95.61, 0.034],
  [25.8, 121.38, '2027-04-11T03:39:13.047Z', 38.67, 75.16, 0.202],
  [51.5, -25.75, '2027-02-17T19:44:46.665Z', 44.22, 105.91, 0.862],
  [51.5, -28.28, '2026-09-28T03:06:59.907Z', 50.56, 188.47, 0.974],
] as const;

describe('moonAt', () => {
  it('stands where the almanac has it, within a degree', () => {
    for (const [lat, lon, t, altitude, bearing, lit] of SEEN) {
      const m = moonAt(lat, lon, Date.parse(t));
      expect(Math.abs(m.altitude - altitude)).toBeLessThan(1);
      const off = ((m.bearing - bearing + 540) % 360) - 180;
      expect(Math.abs(off) * Math.cos((altitude * Math.PI) / 180)).toBeLessThan(1);
      expect(Math.abs(m.lit - lit)).toBeLessThan(0.02);
    }
  });
});
