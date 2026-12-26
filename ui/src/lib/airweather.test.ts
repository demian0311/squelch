import { describe, expect, it } from 'vitest';
import { placeLabels } from './airplanes';
import { labelOf, weatherLabels, weatherMarks, weatherText, weatherTitle } from './airweather';
import type { AirportWeather } from './api';

const NOW = 1_800_000_000_000;
const at = (p: Partial<AirportWeather>): AirportWeather => ({ icao: 'TJSJ', name: 'San Juan', lat: 0, lon: 0, at: NOW / 1000 - 600, wind_deg: 90, wind_kt: 10, gust_kt: null, cloud_ft: null, fog: false, sees_mi: null, ...p });

describe('airport weather', () => {
  it('writes the wind, and cloud only when it is low', () => {
    expect(weatherText(at({}), 'kn')).toBe('wind 10 kn');
    expect(weatherText(at({ gust_kt: 20 }), 'mph')).toBe('wind 12–23 mph');
    expect(weatherText(at({ cloud_ft: 700 }), 'kn')).toBe('wind 10 kn · cloud 700 ft');
    expect(weatherText(at({ cloud_ft: 5500 }), 'kn')).toBe('wind 10 kn');
    expect(weatherText(at({ wind_kt: 0, wind_deg: null, cloud_ft: 200, fog: true }), 'kn')).toBe('no wind · fog');
  });
  it('copes with a report that lacks parts', () => {
    const bare = at({ wind_kt: null, wind_deg: null });
    expect(weatherText(bare, 'kn')).toBe('');
    expect(weatherMarks([bare], () => ({ x: 0, y: 0 }), { x: 0, y: 0, halfKm: 100 }, 100, 1, 'kn', NOW)).toEqual([]);
    expect(weatherTitle(at({ wind_deg: null }), 'kn')).toContain('wind 10 kn from changing directions.');
  });
  it('says where the wind comes from', () => {
    expect(weatherTitle(at({ cloud_ft: 5500, sees_mi: '10+' }), 'kn')).toContain('San Juan: wind 10 kn from E, cloud at 5,500 ft, you can see 10+ mi. ');
    expect(weatherTitle(at({ sees_mi: '4.97' }), 'kn')).toContain('see 5 mi. ');
  });
  it('draws low cloud before wind, none too near another, twice, old or out of view', () => {
    const list = [at({ icao: 'WIND', wind_kt: 30 }), at({ icao: 'LOW', lon: 10, cloud_ft: 500 }), at({ icao: 'FAR', lon: 90 }), at({ icao: 'FAR', lon: 90 }), at({ icao: 'OUT', lon: 300 }), at({ icao: 'OLD', lon: -90, at: NOW / 1000 - 3 * 3600 })];
    const marks = weatherMarks(list, (x, y) => ({ x, y }), { x: 0, y: 0, halfKm: 200 }, 200, 1, 'kn', NOW);
    expect(marks.map((m) => m.w.icao)).toEqual(['LOW', 'FAR']);
  });
  it('gives way to names already on the map', () => {
    const marks = weatherMarks([at({ wind_deg: null })], () => ({ x: 0, y: 0 }), { x: 0, y: 0, halfKm: 200 }, 200, 1, 'kn', NOW);
    const none = weatherLabels(marks, [], new Map(), 0, 1, 6, 13);
    expect(labelOf(none, marks[0], 1, 6)?.anchor).toBe('start');
    const planes = [{ id: 'a', x: 20, y: 0, text: 'United 1432', r: 10 }];
    const placed = placeLabels(planes, 1, 6, 13);
    expect(labelOf(weatherLabels(marks, planes, placed, 0, 1, 6, 13), marks[0], 1, 6)?.anchor).not.toBe('start');
    const wall = [{ id: '', x: 0, y: 0, text: '', r: 300 }];
    expect(labelOf(weatherLabels(marks, wall, new Map(), 0, 1, 6, 13), marks[0], 1, 6)).toBeUndefined();
  });
});
