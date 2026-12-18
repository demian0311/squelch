import { describe, expect, it } from 'vitest';
import { hdState, nextHd, nowLines, trafficGrid } from './hd';
import type { Hd, HdImage, Rds } from './api';

describe('nextHd', () => {
  it('cycles off → HD1 → HD2 → off', () => {
    expect(nextHd(null, [0, 1])).toBe(0);
    expect(nextHd(0, [0, 1])).toBe(1);
    expect(nextHd(1, [0, 1])).toBe(null);
  });
  it('offers HD1 before any program is known', () => {
    expect(nextHd(null, [])).toBe(0);
    expect(nextHd(0, [])).toBe(null);
  });
});

describe('trafficGrid', () => {
  const tile = (row: number, col: number): HdImage => ({ kind: 'traffic', name: '', row, col, data_url: `${row}${col}` });
  it('places tiles row-major and leaves gaps empty', () => {
    const g = trafficGrid([tile(1, 1), tile(3, 3), { kind: 'logo', name: '', row: 0, col: 0, data_url: 'x' }])!;
    expect(g[0]).toBe('11');
    expect(g[8]).toBe('33');
    expect(g.filter(Boolean)).toHaveLength(2);
  });
  it('is null without tiles', () => {
    expect(trafficGrid([])).toBeNull();
  });
});

describe('hdState', () => {
  it('reports the furthest stage reached', () => {
    expect(hdState({ error: null, synced: false, digital: false }, true)).toMatch(/Looking/);
    expect(hdState({ error: null, synced: true, digital: true }, true)).toBe('Playing digital audio');
    expect(hdState({ error: 'no lib', synced: false, digital: false }, true)).toBe('no lib');
  });
  it('offers digital audio while decoding in the background', () => {
    expect(hdState({ error: null, synced: true, digital: true }, false)).toMatch(/available/);
    expect(hdState({ error: null, synced: true, digital: false }, false)).toBe('Locked on');
  });
});

describe('nowLines', () => {
  const hd = (o: Partial<Hd>): Hd => ({ error: null, program: 0, programs: [0], synced: true, digital: true, name: null, slogan: null, message: null, title: null, artist: null, album: null, mer_db: null, ber: null, images_rev: 0, incoming: null, ...o });
  const rds = (o: Partial<Rds>): Rds => ({ pi: null, call: null, ps: null, radiotext: null, pty: null, title: null, artist: null, ...o });
  it('takes the HD song with artist and album', () => {
    expect(nowLines(hd({ title: 'Heat Waves', artist: 'Glass Animals', album: 'Dreamland' }), rds({ radiotext: 'x' }))).toEqual({ song: 'Heat Waves', who: 'Glass Animals · Dreamland', note: null });
  });
  it('falls back on RT+ title and artist, then on RadioText', () => {
    expect(nowLines(null, rds({ title: 'Ophelia', artist: 'The Lumineers', radiotext: 'Ophelia - The Lumineers' })).song).toBe('Ophelia');
    expect(nowLines(null, rds({ radiotext: 'Traffic on the 3s' }))).toEqual({ song: 'Traffic on the 3s', who: null, note: null });
  });
  it('has no song when nothing was named', () => {
    expect(nowLines(null, rds({ ps: 'KTCL' })).song).toBe(null);
    expect(nowLines(hd({ name: 'KVOD', slogan: 'CPR Classical' }), null)).toEqual({ song: null, who: 'KVOD · CPR Classical', note: null });
  });
});
