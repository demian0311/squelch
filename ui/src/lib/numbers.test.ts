import { describe, expect, it } from 'vitest';
import type { NumberEvent } from './api';
import { bookedFor, dueLine, factsOf, inReach, kindOf, noteText, numberNames, numberRows, numbersSummary, ON_AIR_MIN, pageOf, toggleNumberBooking, tuneOf, whatLine, whoLine } from './numbers';

const ev = (station: string, khz: number | null, mode: string, start: number, note = ''): NumberEvent => ({ station, khz, mode, note, start });
const T = Date.UTC(2026, 11, 13, 12, 0) / 1000;

describe('number stations', () => {
  it('finds facts by id, then without the variant letter', () => {
    expect(factsOf('E11')?.name).toBe('Oblique');
    expect(factsOf('S11a')?.name).toBe('Cherta');
    expect(factsOf('P03i')?.operator).toBe('Polish 11');
    expect(factsOf('F06a')?.sites.length).toBe(3);
    expect(factsOf('Z99')).toBeNull();
    expect(pageOf('E11')).toBe('https://priyom.org/number-stations/english/e11');
    expect(pageOf('P03k')).toBe('https://priyom.org/number-stations');
  });

  it('says what a station is and probably whose', () => {
    expect(whatLine(ev('E11', 5672, 'USB', T))).toBe('Oblique · Woman reading numbers in English');
    expect(whatLine(ev('M12', 10319, 'CW', T))).toBe('Morse code');
    expect(whatLine(ev('XPA2', 8000, 'USB', T))).toBe('Data, no voice');
    expect(whatLine(ev('F06', 8000, 'RTTY', T))).toBe('Data, no voice');
    expect(whoLine('S06')).toBe('Probably Russia · Russian 6 · from Moscow, Orenburg or Chita');
    expect(whoLine('V13')).toBe('Probably Taiwan · from Taiwan');
    expect(whoLine('M01')).toBe('Probably Russia');
    expect(whoLine('Z99')).toMatch(/Not in the app/);
  });

  it('knows data from voice', () => {
    expect(kindOf(ev('F06', 1, 'RTTY', T))).toBe('data');
    expect(kindOf(ev('XPB', 1, 'USB', T))).toBe('data');
    expect(kindOf(ev('M14', 1, 'CW', T))).toBe('morse');
    expect(kindOf(ev('E07', 1, 'USB', T))).toBe('voice');
  });

  it('tunes what this radio reaches', () => {
    expect(inReach(5672)).toBe(true);
    expect(inReach(14410)).toBe(false);
    expect(inReach(20167)).toBe(false);
    expect(inReach(26472)).toBe(true);
    expect(inReach(400)).toBe(false);
    expect(inReach(null)).toBe(false);
    expect(tuneOf(ev('E11', 5672, 'USB', T))).toEqual({ hz: 5_672_000, mode: 'usb' });
    expect(tuneOf(ev('V13', 9276, 'USB/AM', T))).toEqual({ hz: 9_276_000, mode: 'usb' });
    expect(tuneOf(ev('M12', 10319, 'CW', T))).toEqual({ hz: 10_318_300, mode: 'usb' });
    expect(tuneOf(ev('F06', 8000, 'RTTY', T))).toEqual({ hz: 7_999_000, mode: 'usb' });
    expect(tuneOf(ev('F06a', null, '', T))).toBeNull();
  });

  it('counts a station on air for ON_AIR_MIN after its start', () => {
    const list = [ev('A', 5000, 'USB', T - ON_AIR_MIN * 60), ev('B', 5000, 'USB', T - 60), ev('C', 6000, 'USB', T + 600), ev('D', null, '', T + 700), ev('E', 7000, 'USB', T + 2 * 86_400)];
    const rows = numberRows(list, T);
    expect(rows.onAir.map((e) => e.station)).toEqual(['B']);
    expect(rows.next.map((e) => e.station)).toEqual(['C']);
    expect(numbersSummary(rows, T, true)).toBe('1 on air · next C in 10 min');
    expect(numbersSummary({ onAir: [], next: [] }, T, false)).toMatch(/Asking/);
  });

  it('leaves out what this radio cannot tune', () => {
    const list = [ev('E07', 16217, 'USB', T - 60), ev('V13', 15388, 'USB', T + 600), ev('E11', 5672, 'USB', T + 1200)];
    const rows = numberRows(list, T);
    expect(rows.onAir).toEqual([]);
    expect(rows.next.map((e) => e.station)).toEqual(['E11']);
    expect(dueLine([...list, ev('E11', 18000, 'USB', T + 3600)], 'E11', T)).toBe('Due once in 1 day · 12:20 UTC · 5.672 MHz');
    expect(dueLine(list, 'E07', T)).toBe('Nothing more in the calendar');
  });

  it('sums up what the calendar holds for a station', () => {
    const list = [ev('E11', 5672, 'USB', T + 3600), ev('E11', 4627, 'USB', T + 86_400 + 600), ev('E11', 9200, 'USB', T - 3600), ev('S06', 7000, 'USB', T)];
    expect(dueLine(list, 'E11', T)).toBe('Due 2 times in 2 days · 12:10–13:00 UTC · 4.627–5.672 MHz');
    expect(dueLine(list, 'M12', T)).toBe('Nothing more in the calendar');
  });

  it('reads the notes', () => {
    expect(noteText('[Target: Pacific]')).toBe('Aimed at the Pacific');
    expect(noteText('[Target: East Asia]')).toBe('Aimed at East Asia');
    expect(noteText('(In case of traffic)')).toBe('In case of traffic');
  });

  it('names frequencies an hour ahead until the window ends', () => {
    const list = [ev('E11', 5672, 'USB', T + 3000), ev('M12', 10319, 'CW', T - 300), ev('S06', 7000, 'USB', T + 4000), ev('E07', 16217, 'USB', T), ev('X', 5672, 'USB', T + 100)];
    expect(numberNames(list, T)).toEqual([
      { mhz: 5.672, name: 'E11 number station', mode: 'usb' },
      { mhz: 10.3183, name: 'M12 number station', mode: 'usb' },
    ]);
  });

  it('books and cancels a recording', () => {
    const e = ev('E11', 5672, 'USB', T + 3600);
    const booked = toggleNumberBooking([], e, 'x');
    expect(booked).toHaveLength(1);
    const s = booked[0];
    expect(s).toMatchObject({ name: 'E11 number station', mhz: 5.672, mode: 'usb', action: 'record', minutes: ON_AIR_MIN + 1, days: [] });
    expect(new Date(`${s.date}T${s.times[0]}`).getTime() / 1000).toBe(T + 3540);
    expect(bookedFor(booked, e)).toBe(s);
    expect(bookedFor(booked, { ...e, start: e.start + 600 })).toBeUndefined();
    expect(toggleNumberBooking(booked, e, 'y')).toEqual([]);
  });
});

describe('a calendar with an event twice', () => {
  it('rows it once', () => {
    const e = { station: 'E11', start: 1000, khz: 5000 } as unknown as Parameters<typeof numberRows>[0][number];
    expect(numberRows([e, { ...e }], 1000).onAir).toHaveLength(1);
  });
});
