import { describe, expect, it } from 'vitest';
import { cwHere, cwSummary, cwTail } from './cw';

describe('cw', () => {
  it('reads in the CW and beacon blocks, in a sideband', () => {
    expect(cwHere('20m', 14_030_000, 'usb')).toBe(true);
    expect(cwHere('20m', 14_100_000, 'usb')).toBe(true);
    expect(cwHere('40m', 7_020_000, 'lsb')).toBe(true);
    expect(cwHere('20m', 14_074_000, 'usb')).toBe(false);
    expect(cwHere('20m', 14_250_000, 'usb')).toBe(false);
    expect(cwHere('20m', 14_030_000, 'am')).toBe(false);
    expect(cwHere('2m', 144_050_000, 'usb')).toBe(true);
  });
  it('shows the end of the text from a word', () => {
    expect(cwTail('CQ CQ DE W1AW')).toBe('CQ CQ DE W1AW');
    expect(cwTail('CQ CQ CQ DE W1AW W1AW K', 12)).toBe('W1AW W1AW K');
  });
  it('says speed and tone once it has them', () => {
    expect(cwSummary(0, 0)).toBe('Listening for Morse');
    expect(cwSummary(18.4, 651)).toBe('18 wpm · 651 Hz tone');
  });
});
