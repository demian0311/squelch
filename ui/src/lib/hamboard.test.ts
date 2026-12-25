import { describe, expect, it } from 'vitest';
import { channelOn, liveOn, sideOf, sidesIn } from './board';
import { HAM_BOARD_IDS, hamBoard } from './hamboard';

describe('hamBoard', () => {
  it('has the published simplex channels, each strip under its own whole MHz', () => {
    const b = hamBoard('2m', [])!;
    expect(b.strips.map((s) => [s.name, s.keys[0], s.keys.at(-1), s.keys.length])).toEqual([['146 MHz', '.400', '.580', 13], ['147 MHz', '.420', '.570', 11]]);
    expect(b.channels.find((c) => c.word === 'Calling')!.hz).toBe(146_520_000);
    expect(hamBoard('70cm', [])!.channels.map((c) => c.key)).toContain('.9125');
    expect(hamBoard('70cm', [])!.channels).toHaveLength(22);
    expect(hamBoard('125', [])!.channels).toHaveLength(7);
    expect(hamBoard('20m', [])).toBeUndefined();
    expect(hamBoard(undefined, [])).toBeUndefined();
  });

  it('every key is one channel, and every side fits a capture', () => {
    const mine = [144.39, 145.115, 146.94, 147.225, 147.3].map((mhz) => ({ mhz, name: `n${mhz}` }));
    for (const id of HAM_BOARD_IDS) {
      const b = hamBoard(id, id === '2m' ? mine : [])!;
      expect(new Set(b.channels.map((c) => c.key)).size).toBe(b.channels.length);
      expect(b.strips.flatMap((s) => s.keys).sort()).toEqual(b.channels.map((c) => c.key).sort());
      for (const [lo, hi] of b.sides) expect(hi - lo).toBeLessThanOrEqual(2_000_000);
      for (const c of b.channels) {
        const [lo, hi] = b.sides[sideOf(b, c.hz)];
        expect(c.hz >= lo && c.hz <= hi).toBe(true);
      }
    }
  });

  it('a bookmark is a tile of its own, or names the channel it is on', () => {
    const b = hamBoard('2m', [{ mhz: 146.55, name: 'Friends' }, { mhz: 145.115, name: 'W0ABC', mode: 'dmr' }])!;
    expect(b.strips[0]).toEqual({ name: 'Your bookmarks', keys: ['145.115'] });
    expect(channelOn(b, 145_115_000)).toMatchObject({ word: 'W0ABC', mode: 'dmr' });
    expect(channelOn(b, 146_550_000)).toMatchObject({ key: '.550', word: 'Friends' });
    expect(liveOn(b, [{ hz: 146_551_000, snr_db: 12 }])).toEqual(new Map([['.550', 12]]));
  });

  it('a bookmark far from the rest has a side of its own', () => {
    const b = hamBoard('70cm', [{ mhz: 442.225, name: 'Far' }])!;
    expect(b.sides).toHaveLength(2);
    expect(sidesIn(b, 445e6, 447e6)).toEqual([0]);
  });
});
