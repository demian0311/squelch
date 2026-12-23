import { describe, expect, it } from 'vitest';
import { chartColours, contrast, groupHue, LAND_CONTRAST, rampGradient, resolve, waterfallStops } from './theme';

const t = resolve({});

describe('groupHue', () => {
  it('gives the built-in groups their own colours', () => {
    expect(groupHue(t, 'listen', [])).toBe(t.blue);
    expect(groupHue(t, 'ham', [])).toBe(t.green);
    expect(groupHue(t, 'space', [])).toBe(t.magenta);
  });
  it('gives unknown groups spare colours in order', () => {
    const ids = ['listen', 'mine', 'yours'];
    expect(groupHue(t, 'mine', ids)).toBe(t.cyan);
    expect(groupHue(t, 'yours', ids)).toBe(t.yellow);
  });
  it('falls back to the accent with no group', () => {
    expect(groupHue(t, undefined, [])).toBe(t.accent);
  });
});

describe('chartColours', () => {
  it('keeps land and water apart in dark, washed-out and light themes', () => {
    const themes = [
      t,
      resolve({ background: '#4a4a4a', darker_background: '#444444', light_foreground: '#777777', yellow: '#807a60', blue: '#8899aa' } as never),
      resolve({ mode: 'light', background: '#fafafa', darker_background: '#e8e8e8', light_foreground: '#606060', yellow: '#b58900', blue: '#268bd2', bright_foreground: '#101010' } as never),
    ];
    for (const x of themes) {
      const c = chartColours(x);
      expect(contrast(c.land, c.water)).toBeGreaterThanOrEqual(LAND_CONTRAST);
    }
  });
});

describe('rampGradient', () => {
  it('places the floor at the bar start and the ramp top past its end', () => {
    const g = rampGradient(['#000000', '#ffffff'], 40, 8, 60);
    expect(g).toBe('linear-gradient(90deg, #000000 -20.0%, #ffffff 150.0%)');
  });
});

describe('waterfallStops', () => {
  it('starts dark and ends on the brightest foreground', () => {
    const s = waterfallStops(t);
    expect(s[0]).toBe(t.darker_background);
    expect(s[s.length - 1]).toBe(t.bright_foreground);
  });
});
