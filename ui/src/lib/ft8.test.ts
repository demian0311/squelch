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
