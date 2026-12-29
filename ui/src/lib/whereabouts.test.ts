import { describe, expect, it } from 'vitest';
import type { Aircraft, Ship } from './api';
import { PLACE_MS, type Aboard } from './ships';
import { EXACT_KM, HEARD_MS, heardPlace, horizonKm, measuredFrom, planesHeard, shipHeard, type Whereabouts } from './whereabouts';

const plane = (lat: number | null, lon: number | null, on_ground = false, alt_ft: number | null = 37_000, messages = 50) => ({ lat, lon, on_ground, alt_ft, messages }) as Aircraft;
const cape = { lat: 28.4, lon: -80.6 };
const ship: Whereabouts = { from: 'ship', lat: 22, lon: -71, ms: 1000, speed: 20, course: 90, reachKm: 20, saved: '32920' };

describe('planesHeard', () => {
  it('is the middle of the planes when the saved location is far from them all', () => {
    expect(planesHeard(null, [plane(22, -72), plane(20, -70), plane(null, null)], cape, '32920', 5)).toMatchObject({ from: 'planes', lat: 21, lon: -71, ms: 5 });
    expect(planesHeard(null, [plane(22, -72)], null, '', 5)).toMatchObject({ lat: 22, lon: -72 });
    expect(planesHeard(null, [plane(10, 179), plane(10, -179)], cape, '32920', 5)!.lon).toBeCloseTo(-180, 6);
  });
  it('is nothing once a plane is near the saved location: you are home', () => {
    expect(planesHeard({ ...ship, from: 'planes' }, [plane(28, -80)], cape, '32920', 5)).toBeNull();
  });
  it('leaves what is known when no plane is in the air, or your ship was heard lately', () => {
    expect(planesHeard(ship, [plane(18, -63, true)], cape, '32920', PLACE_MS * 2)).toBe(ship);
    expect(planesHeard(ship, [plane(21, -70)], cape, '32920', 2000)).toBe(ship);
  });
  it('takes a low plane as the place, and keeps it while only high ones are heard', () => {
    const low = planesHeard(null, [plane(18.3, -65, false, 1_500), plane(20, -66)], cape, '32920', 1000)!;
    expect(low).toMatchObject({ lat: 18.3, lon: -65 });
    expect(low.reachKm).toBeLessThanOrEqual(EXACT_KM);
    expect(planesHeard(low, [plane(20, -66)], cape, '32920', 3600_000)).toBe(low);
    // the same plane a little lower does not move it
    expect(planesHeard(low, [plane(18.5, -65.2, false, 1_400)], cape, '32920', 60_000)).toBe(low);
    expect(planesHeard(null, [plane(20, -66)], cape, '32920', 1000)!.reachKm).toBeGreaterThan(EXACT_KM);
  });
  it('leaves a place that is far from every plane heard now', () => {
    expect(planesHeard(ship, [plane(47, 8)], cape, '32920', 2000)).toMatchObject({ from: 'planes', lat: 47 });
  });
  it('does not believe a plane heard a few times', () => {
    expect(planesHeard(null, [plane(47, 8, false, 1_000, 3)], cape, '32920', 5)).toBeNull();
  });
});

describe('shipHeard', () => {
  const s = { lat: 28.41, lon: -80.6, speed: 0, course: null, heading: 90, pos_ms: 5 } as Ship;
  it('lets the saved location stand with the ship near it', () => {
    expect(shipHeard(s, cape, '32920')).toBeNull();
    expect(shipHeard({ ...s, lat: 22 }, cape, '32920')).toMatchObject({ from: 'ship', lat: 22 });
    expect(shipHeard(s, null, '')).toMatchObject({ lat: 28.41 });
  });
});

it('hears a plane at 1,000 ft within about 85 km and one at 37,000 ft past 400', () => {
  expect(horizonKm(1_000)).toBeCloseTo(85, 0);
  expect(horizonKm(37_000)).toBeGreaterThan(400);
});

describe('heardPlace', () => {
  it('moves the ship on, then holds it, then gives up', () => {
    const p = heardPlace(ship, '32920', ship.ms + PLACE_MS)!;
    expect(p.lat).toBe(22);
    expect(p.lon).toBeCloseTo(-69.9, 6);
    expect(heardPlace(ship, '32920', ship.ms + PLACE_MS * 3)).toEqual(p);
    expect(heardPlace(ship, '32920', ship.ms + HEARD_MS + 1)).toBeNull();
  });
  it('gives way to a location typed since', () => {
    expect(heardPlace(ship, '80203', ship.ms)).toBeNull();
  });
});

describe('measuredFrom', () => {
  const aboard = (lat: number, lon: number, trusted: boolean) => ({ at: { lat, lon }, trusted }) as Aboard;
  it('is your ship while trusted, then the saved location only if the ship was near it', () => {
    expect(measuredFrom(aboard(22, -71, true), cape)).toEqual({ lat: 22, lon: -71 });
    expect(measuredFrom(aboard(22, -71, false), cape)).toBeNull();
    expect(measuredFrom(aboard(28.4, -80.5, false), cape)).toBe(cape);
    expect(measuredFrom(null, cape)).toBe(cape);
    expect(measuredFrom(aboard(22, -71, true), null)).toEqual({ lat: 22, lon: -71 });
  });
});
