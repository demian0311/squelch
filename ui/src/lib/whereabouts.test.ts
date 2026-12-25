import { describe, expect, it } from 'vitest';
import type { Aircraft } from './api';
import { PLACE_MS } from './ships';
import { HEARD_MS, heardPlace, planesHeard, type Whereabouts } from './whereabouts';

const plane = (lat: number | null, lon: number | null, on_ground = false) => ({ lat, lon, on_ground }) as Aircraft;
const cape = { lat: 28.4, lon: -80.6 };
const ship: Whereabouts = { from: 'ship', lat: 22, lon: -71, ms: 1000, speed: 20, course: 90, saved: '32920' };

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
    expect(planesHeard(ship, [plane(18, -63)], cape, '32920', 2000)).toBe(ship);
    expect(planesHeard(ship, [plane(18, -63)], cape, '32920', PLACE_MS * 2)).toMatchObject({ from: 'planes' });
  });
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
