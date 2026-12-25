import { describe, expect, it } from 'vitest';
import { freqTicks } from './freqscale';

const texts = (vs: number, ve: number, w: number) => freqTicks(vs, ve, w).map((t) => t.text);

describe('freqTicks', () => {
  it('thins the numbers under the narrow Airplanes waterfall', () => {
    expect(texts(1089.1e6, 1090.9e6, 338)).toEqual(['1089.5', '1090.0', '1090.5']);
  });
  it('keeps the full waterfall as it was', () => {
    expect(texts(14.0e6, 14.35e6, 924)).toEqual(['14.05', '14.10', '14.15', '14.20', '14.25', '14.30']);
  });
  it('never lets two numbers touch or run off an end', () => {
    for (const mhz of [0.6, 7.1, 101.1, 446, 1090])
      for (const span of [3e3, 12e3, 48e3, 200e3, 1.8e6, 2.4e6])
        for (const w of [150, 240, 338, 500, 924, 1600]) {
          const t = freqTicks(mhz * 1e6 - span / 2, mhz * 1e6 + span / 2, w);
          t.forEach((a, i) => {
            const half = (a.text.length * 6) / 2;
            const x = (a.left / 100) * w;
            expect(x - half).toBeGreaterThanOrEqual(0);
            expect(x + half).toBeLessThanOrEqual(w);
            if (i) expect(((a.left - t[i - 1].left) / 100) * w).toBeGreaterThan(2 * half + 8);
          });
          if (w >= 240) expect(t.length).toBeGreaterThan(0);
        }
  });
  it('is empty before the page has a width', () => {
    expect(freqTicks(1e6, 2e6, 0)).toEqual([]);
  });
});
