import { describe, expect, it } from 'vitest';
import type { AprsStation } from './api';
import { aprsGroups, aprsPage, aprsSay, doing, facts, sortOf, viaWord } from './aprs';

const at = (name: string, over: Partial<AprsStation> = {}): AprsStation => ({ name, by: null, symbol: '/>', lat: 39.8, lon: -105, course: null, speed_kn: null, alt_ft: null, weather: null, comment: '', status: null, message: null, via: [], heard: 1, at_ms: 0, pos_ms: 0, power_db: -30, ...over });
const wx = { wind_deg: 310, wind_mph: 9, gust_mph: 17, temp_f: 28, rain_in: 0, humidity: 41, pressure_mb: 1014.2 };

describe('aprs', () => {
  it('reads a symbol, plain or with a letter laid over it', () => {
    expect(['/>', 'S#', '\\_', '/[', '/O', '\\O', null].map(sortOf)).toEqual(['road', 'relay', 'weather', 'foot', 'air', 'other', 'other']);
  });
  it('says what a station is doing', () => {
    expect(doing(at('A', { speed_kn: 48, course: 90 }))).toBe('Vehicle · 55 mph E');
    expect(doing(at('A', { symbol: '/_', weather: wx }))).toBe('28 °F · wind 9 mph from NW');
    expect(doing(at('A', { symbol: '/O', alt_ft: 61200 }))).toBe('In the air · 61,200 ft');
  });
  it('groups the rows, nearest first', () => {
    const list = [at('FAR', { lat: 41 }), at('NEAR'), at('CAR', { speed_kn: 20 }), at('WX', { symbol: '/_', weather: wx }), at('RLY', { symbol: '/#' }), at('LOST', { lat: null, lon: null })];
    const g = aprsGroups(list, { lat: 39.7, lon: -105 });
    expect(g.map((x) => [x.title, ...x.rows.map((r) => r.s.name)])).toEqual([['On the move', 'CAR'], ['Weather', 'WX'], ['Staying put', 'NEAR', 'FAR'], ['Relays', 'RLY'], ['No position yet', 'LOST']]);
    expect(g[0].rows[0].where).toMatch(/ mi N$/);
    expect(aprsGroups(list, null)[0].rows[0].where).toBeNull();
  });
  it('tells how it was heard and whose page to open', () => {
    expect([[], ['N0RLY'], ['']].map((via) => viaWord(at('A', { via })))).toEqual(['straight from it', 'through N0RLY', 'through a relay']);
    expect(aprsPage(at('FIELD DAY', { by: 'N0HOME' }))).toBe('https://aprs.fi/info/a/N0HOME');
    expect(facts(at('A', { comment: 'hi' }))).toEqual([['Says', 'hi'], ['Heard', 'straight from it · 1 time']]);
    expect([aprsSay(0, true), aprsSay(1, true), aprsSay(3, false)]).toEqual(['Listening for stations', '1 station heard', 'The APRS channel is out of view']);
  });
});
