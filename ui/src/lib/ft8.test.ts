import { describe, expect, it } from 'vitest';
import type { Band, Ft8Message } from './api';
import { FT8_KEEP, ft8Here, ft8Summary, ft8Time, isCq, mergeFt8 } from './ft8';

const band = { id: '20m', names: [{ mhz: 14.074, name: 'FT8' }, { mhz: 14.23, name: 'SSTV' }] } as unknown as Band;
const msg = (slot_ms: number, hz: number, text: string): Ft8Message => ({ slot_ms, dial_hz: 14_074_000, hz, dt: 0.5, score: 20, text });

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

import { arcPath, ft8Stations, gridCentre, gridCorner, gridOf, senderOf } from './ft8';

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
  });
  it('places squares', () => {
    // DM79 holds Denver
    expect(gridCorner('DM79')).toEqual({ lon: -106, lat: 39 });
    expect(gridCentre('DM79')).toEqual({ lon: -105, lat: 39.5 });
    expect(gridCentre('FN20')).toEqual({ lon: -75, lat: 40.5 });
  });
});

describe('ft8Stations', () => {
  const m = (slot_ms: number, text: string): Ft8Message => ({ slot_ms, dial_hz: 14_074_000, hz: 1000, dt: 0.5, score: 20, text });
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
