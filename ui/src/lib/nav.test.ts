import { describe, expect, it } from 'vitest';
import toml from '../../../crates/radio/src/default_bands.toml?raw';
import { bandBlurb, headline, railGroups, splitUnheard, settingsSection } from './nav';
import type { Band, BandPlan } from './api';

const b = (id: string, group: string, low: number, sub?: string): Band => ({ id, group, name: id, icon: 'wave', mode: 'usb', low_mhz: low, high_mhz: low + 1, start_mhz: low, bookmarks: [], sub });

describe('headline', () => {
  it('leads with the name when something is named', () => {
    expect(headline('KOSI', 'Wide FM · stereo')).toEqual({ title: 'KOSI', sub: 'Wide FM · stereo' });
  });
  it('makes the state the headline when nothing is', () => {
    expect(headline(null, 'Hearing 2 repeaters at once · whoever talks first plays')).toEqual({ title: 'Hearing 2 repeaters at once', sub: 'Whoever talks first plays' });
    expect(headline(undefined, 'Quiet right now')).toEqual({ title: 'Quiet right now', sub: '' });
    expect(headline(undefined, '')).toEqual({ title: '', sub: '' });
  });
});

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
  it('takes the bands the antenna cannot hear out, keeping the current one', () => {
    const plan: BandPlan = { groups: [{ id: 'ham', name: 'Ham radio' }, { id: 'hf', name: 'HF only' }], bands: [b('2m', 'ham', 144), b('80m', 'ham', 3.5), b('40m', 'hf', 7), b('20m', 'hf', 14)] };
    const g = railGroups(plan).map((x) => ({ ...x, bands: x.bands.map((band) => ({ band })) }));
    const cant = (x: Band) => x.low_mhz < 24;
    const ids = (r: ReturnType<typeof splitUnheard<{ band: Band }>>) => [r.groups.map((x) => x.bands.map((y) => y.band.id)), r.away.map((y) => y.band.id)];
    expect(ids(splitUnheard(g, cant, 'show', null))).toEqual([[['80m', '2m'], ['40m', '20m']], []]);
    expect(ids(splitUnheard(g, cant, 'fold', null))).toEqual([[['2m']], ['80m', '40m', '20m']]);
    expect(ids(splitUnheard(g, cant, 'hide', '20m'))).toEqual([[['2m'], ['20m']], ['80m', '40m']]);
  });
});

describe('settingsSection', () => {
  it('keeps a remembered section and falls back to Radio', () => {
    expect(settingsSection('display')).toBe('display');
    expect(settingsSection('gone')).toBe('radio');
    expect(settingsSection(null)).toBe('radio');
  });
});
