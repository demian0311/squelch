import { describe, expect, it } from 'vitest';
import { guide } from './guide';
import { SIGNALS } from './signals';

describe('SIGNALS', () => {
  it('each opens at a paragraph its guide really has', () => {
    for (const [id, view, signals] of [
      ['air', 'air', [SIGNALS.adsb, SIGNALS.voice, SIGNALS.acars]],
      ['marine', 'ships', [SIGNALS.ais]],
    ] as const) {
      const html = guide(id, view)!.html;
      for (const s of signals) expect(html.split(`<p>${s.at}`).length, s.name).toBe(2);
    }
  });
});
