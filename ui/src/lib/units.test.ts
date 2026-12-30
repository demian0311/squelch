import { afterEach, describe, expect, it } from 'vitest';
import { climbMs, climbRate, depth, far, height, heightEdge, highUp, rain, readUnits, size, speed, speedMs, speedMph, temperature, units, UNITS, within } from './units.svelte';

afterEach(() => (units.now = 'miles'));
/** What `f` says in miles, kilometres and nautical. */
const all = (f: () => string) => UNITS.map(([u]) => ((units.now = u), f()));

describe('units', () => {
  it('says a distance, a short one in feet or metres', () => {
    expect(all(() => far(18))).toEqual(['11 mi', '18 km', '9.7 nm']);
    expect(all(() => far(0.09))).toEqual(['300 ft', '90 m', '300 ft']);
    expect(all(() => far(0.45))).toEqual(['0.3 mi', '450 m', '0.2 nm']);
    expect(all(() => far(8000))).toEqual(['4,971 mi', '8,000 km', '4,320 nm']);
    units.now = 'kilometres';
    expect([far(0.997), far(9.97)]).toEqual(['1.0 km', '10 km']);
  });
  it('rounds a limit up', () => {
    expect(all(() => within(3 * 1.852))).toEqual(['within 3.5 mi', 'within 5.6 km', 'within 3.0 nm']);
  });
  it('says a speed', () => {
    expect(all(() => speed(460.6))).toEqual(['530 mph', '853 km/h', '461 kn']);
    expect(all(() => speed(5))).toEqual(['5.8 mph', '9.3 km/h', '5.0 kn']);
    expect(all(() => speedMs(18))).toEqual(['40 mph', '65 km/h', '35 kn']);
    expect(all(() => speedMph(9))).toEqual(['9 mph', '14 km/h', '8 kn']);
  });
  it('says a height and a climb', () => {
    expect(all(() => height(25250))).toEqual(['25,250 ft', '7,700 m', '25,250 ft']);
    expect(all(() => heightEdge(5000))).toEqual(['5,000', '1,500', '5,000']);
    expect(all(() => highUp(12300))).toEqual(['40,400 ft', '12.3 km', '40,400 ft']);
    expect(all(() => climbRate(-1216))).toEqual(['1,216 ft/min', '6.2 m/s', '1,216 ft/min']);
    expect(all(() => climbMs(5.1))).toEqual(['1,000 ft/min', '5.1 m/s', '1,000 ft/min']);
  });
  it('says a ship and the weather', () => {
    expect(all(() => size(362, 47))).toEqual(['1,188 × 154 ft', '362 × 47 m', '1,188 × 154 ft']);
    expect(all(() => depth(9.3))).toEqual(['31 ft', '9.3 m', '31 ft']);
    expect(all(() => temperature(28))).toEqual(['28 °F', '-2 °C', '28 °F']);
    expect(all(() => rain(0.1))).toEqual(['0.10 in', '2.5 mm', '0.10 in']);
  });
  it('takes a word it does not know as miles', () => {
    expect([readUnits('nautical'), readUnits('furlongs'), readUnits(null)]).toEqual(['nautical', 'miles', 'miles']);
  });
});
