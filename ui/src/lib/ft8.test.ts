import { describe, expect, it } from 'vitest';
import type { Band, Ft8Message } from './api';
import { FT8_KEEP, ft8Here, ft8Summary, ft8Time, isCq, mergeFt8 } from './ft8';

const band = { id: '20m', names: [{ mhz: 14.074, name: 'FT8' }, { mhz: 14.23, name: 'SSTV' }] } as unknown as Band;
const msg = (slot_ms: number, hz: number, text: string): Ft8Message => ({ mode: 'ft8', slot_ms, dial_hz: 14_074_000, hz, dt: 0.5, score: 20, text });

describe('ft8Here', () => {
  it('is on for USB on the FT8 frequency only', () => {
    expect(ft8Here(band, 14_074_000, 'usb')).toBe(true);
    expect(ft8Here(band, 14_074_800, 'usb')).toBe(true);
    expect(ft8Here(band, 14_076_000, 'usb')).toBe(false);
    expect(ft8Here(band, 14_074_000, 'lsb')).toBe(false);
    expect(ft8Here(band, 14_230_000, 'usb')).toBe(false);
    expect(ft8Here(null, 14_074_000, 'usb')).toBe(false);
  });
});

describe('mergeFt8', () => {
  it('puts the newest slot first and drops repeats', () => {
    const a = mergeFt8([], [msg(15_000, 900, 'CQ K1ABC FN42'), msg(15_000, 300, 'W1AW K1ABC -10')]);
    const b = mergeFt8(a, [msg(15_000, 900, 'CQ K1ABC FN42'), msg(30_000, 1200, 'CQ N0CALL DM79')]);
    expect(b.map((m) => m.text)).toEqual(['CQ N0CALL DM79', 'W1AW K1ABC -10', 'CQ K1ABC FN42']);
    expect(mergeFt8(b, [msg(15_000, 900, 'CQ K1ABC FN42')])).toBe(b);
  });
  it('keeps at most FT8_KEEP', () => {
    const many = Array.from({ length: FT8_KEEP + 20 }, (_, i) => msg(i * 15_000, 500, `CQ X${i}`));
    expect(mergeFt8([], many)).toHaveLength(FT8_KEEP);
  });
});

describe('words', () => {
  it('reads time, CQ and the summary', () => {
    expect(ft8Time(Date.UTC(2026, 10, 27, 21, 46, 30))).toBe('21:46:30');
    expect(isCq('CQ DX R6WA LN32')).toBe(true);
    expect(isCq('OH3NIV ZS6S -03')).toBe(false);
    expect(ft8Summary(0, 0)).toBe('Waiting for the first whole slot');
    expect(ft8Summary(3, 1)).toBe('1 message · 3 slots decoded');
  });
});

import { geoOrthographic } from 'd3-geo';
import { EARTH_KM, familyOf, messagesOf, placeGrid, dialCounts, dialTitle, ft8Dials, globeAt, arcPath, dbText, distanceBearing, filterFt8, ft8Stations, gridCentre, gridCorner, gridOf, readMessage, senderOf, squaresOf } from './ft8';

describe('squares and senders', () => {
  it('reads the square only where one ends the message', () => {
    expect(gridOf('CQ DX N9CBW EM78')).toBe('EM78');
    expect(gridOf('KE4IK KE8NQL EN91')).toBe('EN91');
    expect(gridOf('AI6P W5COE RR73')).toBeNull();
    expect(gridOf('K7ZYV N7NHS -08')).toBeNull();
    expect(gridOf('CQ EM78')).toBeNull();
  });
  it('finds who sent it', () => {
    expect(senderOf('CQ DX N9CBW EM78')).toBe('N9CBW');
    expect(senderOf('CQ POTA W0LQB EM11')).toBe('W0LQB');
    expect(senderOf('CQ W5RL EM12')).toBe('W5RL');
    expect(senderOf('KE4IK KE8NQL EN91')).toBe('KE8NQL');
    expect(senderOf('KE0QQQ <...> -04')).toBeNull();
    expect(senderOf('CQ DX K1ABC')).toBe('K1ABC');
  });
  it('places squares', () => {
    // DM79 holds Denver
    expect(gridCorner('DM79')).toEqual({ lon: -106, lat: 39 });
    expect(gridCentre('DM79')).toEqual({ lon: -105, lat: 39.5 });
    expect(gridCentre('FN20')).toEqual({ lon: -75, lat: 40.5 });
  });
});

describe('ft8Stations', () => {
  const m = (slot_ms: number, text: string): Ft8Message => ({ mode: 'ft8', slot_ms, dial_hz: 14_074_000, hz: 1000, dt: 0.5, score: 20, text });
  it('keeps one per sender, newest first, placing a report by an older square', () => {
    const list = [m(45_000, 'W1AW K1ABC -10'), m(30_000, 'CQ N0CALL DM79'), m(15_000, 'CQ K1ABC FN42'), m(0, 'CQ OLD AA00')];
    const s = ft8Stations(list, 45_000, 40_000);
    expect(s.map((x) => [x.call, x.grid, x.last.text])).toEqual([
      ['K1ABC', 'FN42', 'W1AW K1ABC -10'],
      ['N0CALL', 'DM79', 'CQ N0CALL DM79'],
    ]);
  });
});

describe('arcPath', () => {
  it('bows to one side', () => {
    expect(arcPath({ x: 0, y: 0 }, { x: 100, y: 0 }, 0.2)).toBe('M0 0Q50 20 100 0');
  });
});

describe('readMessage', () => {
  const r = (t: string) => { const x = readMessage(t); return [x.from, x.to, x.kind, x.words, x.report]; };
  it('reads every turn of a contact', () => {
    expect(r('CQ W8HFZ EN90')).toEqual(['W8HFZ', null, 'cq', 'Calling anyone', null]);
    expect(r('CQ DX N9CBW EM78')).toEqual(['N9CBW', null, 'cq', 'Calling far-away stations', null]);
    expect(r('CQ POTA W0LQB EM11')).toEqual(['W0LQB', null, 'cq', 'Calling from a park', null]);
    expect(r('CQ NA W1AW')).toEqual(['W1AW', null, 'cq', 'Calling North America', null]);
    expect(r('JA1UQA WA8ZZA EN81')).toEqual(['WA8ZZA', 'JA1UQA', 'answer', 'Answering, with square', null]);
    expect(r('WA9SUG VE3ODR +00')).toEqual(['VE3ODR', 'WA9SUG', 'report', 'Signal report', 0]);
    expect(r('KA0SPM KE8YOU R-09')).toEqual(['KE8YOU', 'KA0SPM', 'roger', 'Got it, and a report', -9]);
    expect(r('AI6P W5COE RR73')).toEqual(['W5COE', 'AI6P', 'done', 'Done, best regards', null]);
    expect(r('AG0U W5CUL 73')).toEqual(['W5CUL', 'AG0U', 'bye', 'Best regards', null]);
    expect(r('K1ABC W1AW RRR')).toEqual(['W1AW', 'K1ABC', 'rrr', 'Got it all', null]);
    expect(r('KE0QQQ <...> -04')).toEqual([null, 'KE0QQQ', 'report', 'Signal report', -4]);
    expect(r('TNX FOR QSO 73 GL')[2]).toBe('text');
  });
  it('writes reports with a real minus', () => {
    expect(dbText(-9)).toBe('−9 dB');
    expect(dbText(3)).toBe('+3 dB');
    expect(dbText(0)).toBe('0 dB');
  });
});

describe('filterFt8', () => {
  const m = (text: string): Ft8Message => ({ mode: 'ft8', slot_ms: 0, dial_hz: 14_074_000, hz: 1000, dt: 0.5, score: 20, text });
  const list = [m('KA0SPM KE8YOU R-09'), m('CQ W8HFZ EN90'), m('KA0SPM KE8YOU EM89'), m('WA9SUG VE3ODR +00'), m('CQ KA0SPM DN70')];
  const sq = squaresOf(list);
  const texts = (l: Ft8Message[]) => l.map((x) => x.text);
  it('keeps one station, both ways', () => {
    expect(texts(filterFt8(list, { call: 'KA0SPM' }, 'all', sq))).toEqual(['KA0SPM KE8YOU R-09', 'KA0SPM KE8YOU EM89', 'CQ KA0SPM DN70']);
  });
  it('keeps one square, by where the sender is', () => {
    expect(texts(filterFt8(list, { square: 'EM89' }, 'all', sq))).toEqual(['KA0SPM KE8YOU R-09', 'KA0SPM KE8YOU EM89']);
  });
  it('keeps calls or reports', () => {
    expect(texts(filterFt8(list, null, 'cq', sq))).toEqual(['CQ W8HFZ EN90', 'CQ KA0SPM DN70']);
    expect(texts(filterFt8(list, null, 'report', sq))).toEqual(['KA0SPM KE8YOU R-09', 'WA9SUG VE3ODR +00']);
  });
});

describe('distanceBearing', () => {
  it('measures Denver to Newington', () => {
    const d = distanceBearing({ lat: 39.74, lon: -104.99 }, { lat: 41.7147, lon: -72.7284 });
    expect(Math.round(d.km / 10) * 10).toBe(2710);
    expect(Math.round(d.deg)).toBe(75);
  });
});

describe('globeAt', () => {
  const den = { lat: 39.74, lon: -104.99 };
  const proj = geoOrthographic().rotate([-den.lon, -den.lat]).scale(EARTH_KM).translate([0, 0]);
  const p = (q: [number, number]) => proj(q);
  it('is km near the listener', () => {
    const a = globeAt(p, den, -104.99, 40.74);
    expect(a.far).toBe(false);
    expect(Math.round(-a.y)).toBe(111);
  });
  it('puts a place past the horizon on the rim, in its direction', () => {
    // Sydney from Denver: about 13,400 km, west-south-west
    const s = globeAt(p, den, 151.2, -33.9);
    expect(s.far).toBe(true);
    expect(Math.round(Math.hypot(s.x, s.y))).toBe(EARTH_KM);
    expect(s.x).toBeLessThan(0);
    expect(s.y).toBeGreaterThan(0);
  });
});

describe('dials', () => {
  const band = { id: '20m', names: [{ mhz: 14.074, name: 'FT8' }, { mhz: 14.078, name: 'JS8Call' }, { mhz: 14.08, name: 'FT4' }, { mhz: 14.1, name: 'Beacons' }] } as unknown as Band;
  it('decodes the FT8 and FT4 a band names', () => {
    expect(ft8Dials(band)).toEqual([{ hz: 14_074_000, mode: 'ft8' }, { hz: 14_080_000, mode: 'ft4' }]);
    expect(ft8Here(band, 14_080_000, 'usb')).toBe(true);
    expect(ft8Here(band, 14_078_000, 'usb')).toBe(false);
  });
  it('counts each dial and puts the count on its card', () => {
    const m = (slot_ms: number, dial_hz: number, mode: 'ft8' | 'ft4'): Ft8Message => ({ mode, slot_ms, dial_hz, hz: 1000, dt: 0.5, score: 20, text: 'CQ K1ABC FN42' });
    const list = [m(150_000, 14_080_000, 'ft4'), m(150_000, 14_074_000, 'ft8'), m(135_000, 14_074_000, 'ft8'), m(0, 14_074_000, 'ft8')];
    const c = dialCounts(list, 120_000);
    expect(c.get(14_074_000)).toBe(2);
    expect(dialTitle('FT8', 14_074_000, c)).toBe('FT8 · 2');
    expect(dialTitle('FT4', 14_080_000, c)).toBe('FT4 · 1');
    expect(dialTitle('JS8Call', 14_078_000, c)).toBe('JS8Call');
  });
});

describe('colours and places', () => {
  it('names the square and subsquare a place is in', () => {
    expect(placeGrid(39.7, -104.9, 4)).toBe('DM79');
    expect(placeGrid(39.7, -104.9)).toBe('DM79nq');
    expect(placeGrid(25.77, -80.19)).toBe('EL95vs');
    expect(placeGrid(-33.87, 151.21)).toBe('QF56od');
  });
  it('folds nine kinds into five colours', () => {
    expect(familyOf(readMessage('CQ K1ABC FN42').kind)).toBe('cq');
    expect(familyOf(readMessage('K1ABC W9XYZ EN61').kind)).toBe('answer');
    expect(familyOf(readMessage('K1ABC W9XYZ R-08').kind)).toBe('report');
    expect(familyOf(readMessage('K1ABC W9XYZ RR73').kind)).toBe('bye');
    expect(familyOf(readMessage('TNX FER QSO').kind)).toBe('text');
  });
  it('finds the newest messages naming a call, as sender or recipient', () => {
    const m = (text: string, slot_ms: number) => ({ text, slot_ms }) as Parameters<typeof messagesOf>[0][number];
    const list = [m('K1ABC W9XYZ 73', 3), m('CQ N0AAA DM79', 2), m('W9XYZ K1ABC R-05', 1), m('CQ W9XYZ EN61', 0)];
    expect(messagesOf(list, 'W9XYZ', 2).map((x) => x.slot_ms)).toEqual([3, 1]);
    expect(messagesOf(list, 'W9XY', 3)).toEqual([]);
  });
});
