import { describe, expect, it } from 'vitest';
import type { Aircraft, AmStation, Flight, FmStation, IssPass, Status } from './api';
import { KEEP_MS, fmPicks, heardCard, hearing, logNotes, newer, nextPass, nextSlots, nightAm, noteNow, repeaterNote, sunsetAfter, type Notes } from './home';
import type { Slot } from './schedule';

const MIN = 60_000;
const NOW = Date.UTC(2026, 11, 25, 22, 20);
const st = (o: object) => ({ adsb: null, p25: null, ships: null, sondes: [], ...o }) as unknown as Status;
const plane = (o: Partial<Aircraft>) => ({ icao: 'a1', callsign: null, registration: null, alt_ft: null, on_ground: null, ...o }) as Aircraft;

describe('hearing', () => {
  it('counts planes and names the lowest in the air', () => {
    const h = hearing(st({ adsb: { aircraft: [plane({ callsign: 'N1', alt_ft: 0, on_ground: true }), plane({ callsign: 'N2', alt_ft: 9000 }), plane({ callsign: 'N3', alt_ft: 7000 })], frames_per_sec: 1 } }), 'air');
    expect(h).toMatchObject({ kind: 'air', n: 3, line: 'Lowest N3 at 7,000 ft' });
  });
  it('does not call a search a tower, nor a tower that has not said which it is', () => {
    const p = { state: 'searching', rfss: 3, site: 55, system: null };
    expect(hearing(st({ p25: p }), 'ps800')).toBeNull();
    expect(hearing(st({ p25: { ...p, state: 'control', site: null } }), 'ps800')).toBeNull();
    expect(hearing(st({ p25: { ...p, state: 'control' } }), 'ps700')).toMatchObject({ kind: 'ems', line: 'Site 3-55' });
  });
  it('leaves shore stations out of the ships', () => {
    expect(hearing(st({ ships: { ships: [{ mmsi: 3669999, power_db: 1 }] } }), 'marine')).toBeNull();
  });
  it('says nothing about a band that is not open', () => {
    expect(hearing(st({ adsb: { aircraft: [plane({})], frames_per_sec: 1 } }), 'fm')).toBeNull();
  });
});

describe('noteNow', () => {
  const at = (n: number, ms: number): Notes => ({ air: { at: ms, n, line: 'x' } });
  it('is the same object when nothing is worth writing', () => {
    const a = at(3, NOW);
    expect(noteNow(a, null, NOW)).toBe(a);
    expect(noteNow(a, { kind: 'air', n: 2, line: 'y' }, NOW + 1000)).toBe(a);
  });
  it('keeps the largest count of one visit, and starts again on the next', () => {
    expect(noteNow(at(9, NOW), { kind: 'air', n: 4, line: 'y' }, NOW + MIN).air).toEqual({ at: NOW + MIN, n: 9, line: 'y' });
    expect(noteNow(at(9, NOW), { kind: 'air', n: 4, line: 'y' }, NOW + 60 * MIN).air!.n).toBe(4);
  });
});

describe('heard here', () => {
  it('drops what is over a day old', () => {
    expect(newer({ at: NOW - KEEP_MS, n: 1, line: '' }, null, NOW)).toBeNull();
    expect(repeaterNote({ '146940000': NOW - KEEP_MS }, 144, 148, NOW)).toBeNull();
    expect(logNotes([{ icao: 'a', last_ms: NOW - KEEP_MS } as Flight], [], NOW)).toEqual({});
  });
  it('joins the log and the last visit', () => {
    expect(newer({ at: NOW - 5, n: 43, line: '' }, { at: NOW - 9, n: 7, line: 'Lowest N3' }, NOW)).toEqual({ at: NOW - 5, n: 43, line: 'Lowest N3' });
  });
  it('counts only the band’s own repeaters', () => {
    expect(repeaterNote({ '146940000': NOW - 9, '145460000': NOW - 5, '449000000': NOW }, 144, 148, NOW)).toEqual({ at: NOW - 5, n: 2, line: 'Last on 145.460 MHz' });
  });
  it('tells silence from never checked', () => {
    expect(heardCard('ships', null, NOW - 5 * MIN, NOW)).toEqual({ big: 'Nothing heard', sub: '', when: 'checked 5 min ago' });
    expect(heardCard('ships', null, undefined, NOW).big).toBe('Not checked yet');
    expect(heardCard('air', { at: NOW, n: 1, line: '' }, undefined, NOW)).toMatchObject({ big: '1 plane', when: 'just now' });
  });
});

describe('on now and coming up', () => {
  const fm = (hz: number, km: number, in_reach = true) => ({ hz, km, reach_km: 60, in_reach, call: `K${hz}` }) as FmStation;
  it('offers heard stations first, one per frequency, none out of reach', () => {
    expect(fmPicks([fm(1, 5), fm(2, 9), fm(2, 12), fm(3, 1, false), fm(4, 30)], [{ hz: 4, snrDb: 20 }]).map((s) => s.hz)).toEqual([4, 1, 2]);
  });
  it('takes only the AM stations that need the dark', () => {
    const am = (call: string, km: number, in_reach: boolean, at_night: boolean) => ({ call, km, in_reach, at_night }) as AmStation;
    expect(nightAm([am('A', 900, false, true), am('B', 20, true, true), am('C', 500, false, true), am('D', 300, false, false)]).map((s) => s.call)).toEqual(['C', 'A']);
  });
  it('finds sunset in Denver on Christmas Day, and none once it is dark', () => {
    // 16:40 local, 23:40 UTC
    expect(Math.abs(sunsetAfter(39.74, -104.99, NOW)! - Date.UTC(2026, 11, 25, 23, 40))).toBeLessThan(3 * MIN);
    expect(sunsetAfter(39.74, -104.99, NOW + 3 * 60 * MIN)).toBeNull();
  });
  it('skips a pass too low to hear when a better one follows', () => {
    const p = (rise: number, max_elevation: number) => ({ rise, max_elevation }) as IssPass;
    expect(nextPass([p(50, 60), p(200, 5), p(300, 50)], 100)!.rise).toBe(300);
    expect(nextPass([p(200, 5)], 100)!.rise).toBe(200);
    expect(nextPass([p(100_000, 50)], 100)).toBeNull();
  });
  it('lists the next bookings of the day', () => {
    const slot = (id: string, time: string, date: string) => ({ id, name: id, times: [time], days: [], date }) as unknown as Slot;
    const now = new Date(2026, 11, 25, 15, 20);
    expect(nextSlots([slot('b', '20:00', '2026-12-25'), slot('a', '16:00', '2026-12-25'), slot('old', '09:00', '2026-12-25'), slot('far', '16:00', '2026-12-27')], now).map((x) => x.slot.id)).toEqual(['a', 'b']);
  });
});
