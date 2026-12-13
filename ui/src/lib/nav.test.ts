import { describe, expect, it } from 'vitest';
import toml from '../../../crates/radio/src/default_bands.toml?raw';
import { bandBlurb, railGroups } from './nav';
import type { Band, BandPlan } from './api';

const b = (id: string, group: string, low: number, sub?: string): Band => ({ id, group, name: id, icon: 'wave', mode: 'usb', low_mhz: low, high_mhz: low + 1, start_mhz: low, bookmarks: [], sub });

describe('band list', () => {
  it('puts ham bands lowest first, whatever order the file lists them in', () => {
    const plan: BandPlan = { groups: [{ id: 'ham', name: 'Ham radio' }, { id: 'none', name: 'Empty' }], bands: [b('2m', 'ham', 144), b('80m', 'ham', 3.5), b('30m', 'ham', 10.1)] };
    const g = railGroups(plan);
    expect(g.map((x) => x.id)).toEqual(['ham']);
    expect(g[0].bands.map((x) => x.id)).toEqual(['80m', '30m', '2m']);
  });
  it('says what a band is for, else its own line, else its range', () => {
    expect(bandBlurb(b('fm', 'listen', 88))).toBe('Music, news and sport');
    expect(bandBlurb(b('mine', 'x', 50, 'My own'))).toBe('My own');
    expect(bandBlurb(b('mine', 'x', 50))).toBe('50–51 MHz');
  });
  it('has a plain line for every shipped band', () => {
    const ids = [...toml.matchAll(/^\[\[band\]\]\nid = "([^"]+)"/gm)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(20);
    for (const id of ids) expect(bandBlurb(b(id, 'x', 1)), id).not.toMatch(/MHz$/);
  });
});
