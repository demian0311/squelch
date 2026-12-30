import { describe, expect, it } from 'vitest';
import { airportSign, chartColours, contrast, DARK, FLOOR_BANDS, FLOOR_CONTRAST, fromOmarchy, groupHue, heightColours, HUE_CONTRAST, LAND_CONTRAST, LIGHT, luminance, onHue, rampGradient, resolve, rgb, SEA_CONTRAST, seaFloor, seaName, SIGN_CONTRAST, terrainColours, waterfallStops } from './theme';

const t = resolve({});

const omarchy = { mode: 'light', name: 'latte', background: '#eff1f5', dark_background: '#dce0e8', yellow: '#df8e1d', blue: '#1e66f5' };

describe('resolve', () => {
  it('takes the look chosen in Settings, or the computer\'s', () => {
    expect(resolve({}, 'light', true)).toEqual(LIGHT);
    expect(resolve({}, 'dark', false)).toEqual(DARK);
    expect(resolve({}, 'auto', false)).toEqual(LIGHT);
    expect(resolve({ name: 'left over' }, 'auto', true)).toEqual(DARK);
  });
  it('keeps an Omarchy theme whatever Settings says', () => {
    expect(fromOmarchy(omarchy)).toBe(true);
    const x = resolve(omarchy, 'dark', true);
    expect([x.background, x.blue, x.mode, x.name]).toEqual(['#eff1f5', '#1e66f5', 'light', 'latte']);
    // what the file leaves out comes from the look of the same brightness
    expect(x.bright_foreground).toBe(LIGHT.bright_foreground);
  });
  it('deepens a hue too pale to read as text', () => {
    expect(contrast(omarchy.yellow, omarchy.background)).toBeLessThan(HUE_CONTRAST);
    expect(contrast(resolve(omarchy).yellow, omarchy.background)).toBeGreaterThanOrEqual(HUE_CONTRAST);
  });
  it('keeps text readable in both of our own looks', () => {
    for (const x of [LIGHT, DARK]) {
      for (const c of ['foreground', 'light_foreground', 'red', 'yellow', 'orange', 'green', 'cyan', 'blue', 'magenta'])
        for (const on of ['background', 'dark_background', 'lighter_background']) expect([c, on, contrast(x[c], x[on]) >= 4]).toEqual([c, on, true]);
      for (const h of ['blue', 'red', 'green', 'orange', 'magenta']) expect(contrast(onHue(x), x[h])).toBeGreaterThanOrEqual(4.5);
    }
  });
});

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

describe('airportSign', () => {
  it('is a blue that white reads on, also from a pale or grey theme', () => {
    for (const x of [DARK, LIGHT, t, resolve({ background: '#4a4a4a', blue: '#8899aa' } as never), resolve({ background: '#202020', blue: '#c0c0c0' } as never)]) {
      const { disc, ink } = airportSign(x);
      expect(contrast(disc, ink)).toBeGreaterThanOrEqual(SIGN_CONTRAST);
      const [r, , b] = rgb(disc);
      expect(b).toBeGreaterThan(r);
    }
  });
});

describe('chartColours', () => {
  it('keeps land and water apart in dark, washed-out and light themes', () => {
    const themes = [
      t,
      LIGHT,
      resolve({ background: '#4a4a4a', darker_background: '#444444', light_foreground: '#777777', yellow: '#807a60', blue: '#8899aa' } as never),
      resolve({ mode: 'light', background: '#fafafa', darker_background: '#e8e8e8', light_foreground: '#606060', yellow: '#b58900', blue: '#268bd2', bright_foreground: '#101010' } as never),
    ];
    for (const x of themes) {
      const c = chartColours(x);
      expect(contrast(c.land, c.water)).toBeGreaterThanOrEqual(LAND_CONTRAST);
      expect(contrast(c.pier, c.water)).toBeGreaterThanOrEqual(LAND_CONTRAST);
    }
  });
  it('draws green land in blue water, also from a theme with no hue', () => {
    const grey = { background: '#4a4a4a', darker_background: '#444444', green: '#aaaaaa', yellow: '#aaaaaa', blue: '#aaaaaa' };
    for (const x of [t, LIGHT, resolve(grey as never), resolve({ ...grey, mode: 'light', background: '#fafafa' } as never)]) {
      const c = chartColours(x);
      const [r, g, b] = rgb(c.land);
      expect(g - Math.max(r, b)).toBeGreaterThan(8);
      const [wr, wg, wb] = rgb(c.water);
      expect(wb - Math.max(wr, wg)).toBeGreaterThan(8);
    }
  });
});

describe('terrainColours', () => {
  it('darkens the slopes away from the light and lightens the others', () => {
    for (const x of [t, LIGHT]) {
      const { land } = chartColours(x);
      const { shadow, light } = terrainColours(x);
      expect(luminance(shadow)).toBeLessThan(luminance(land));
      expect(luminance(light)).toBeGreaterThan(luminance(land));
    }
  });
});

describe('height colours', () => {
  it('are by night no brighter than the land, so planes stand out over mountains', () => {
    for (const x of [t, DARK]) for (const [, c] of [...terrainColours(x).heights, ...terrainColours(x).low]) expect(luminance(c)).toBeLessThanOrEqual(luminance(chartColours(x).land));
  });
});

describe('seaName', () => {
  it('reads on the water by night and by day', () => {
    for (const x of [t, LIGHT]) {
      const { water } = chartColours(x);
      expect(contrast(seaName(x, water), water)).toBeGreaterThanOrEqual(SEA_CONTRAST);
    }
  });
  it('reads over the sea floor, which never gets paler with depth', () => {
    for (const x of [t, LIGHT]) {
      const floor = seaFloor(x);
      for (const c of floor.slice(0, FLOOR_BANDS)) expect(contrast(seaName(x, chartColours(x).water), c)).toBeGreaterThanOrEqual(FLOOR_CONTRAST);
      floor.slice(1).forEach((c, i) => expect(luminance(c)).toBeLessThanOrEqual(luminance(floor[i])));
      for (const c of floor) expect(contrast(chartColours(x).land, c)).toBeGreaterThanOrEqual(LAND_CONTRAST);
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
  it('runs from pale to dark in a light theme', () => {
    const s = waterfallStops(LIGHT).map((c) => contrast(c, '#ffffff'));
    expect(s[0]).toBeLessThan(1.3);
    expect(s[s.length - 1]).toBeGreaterThan(10);
  });
});

describe('trail colours by day', () => {
  it('keeps the cool ones darker than the water, or they are lost on it', () => {
    const { water } = chartColours(resolve(LIGHT));
    for (const c of heightColours(resolve(LIGHT)).slice(3, 6)) {
      expect(luminance(c)).toBeLessThan(luminance(water));
      expect([c, contrast(c, water) >= 1.8]).toEqual([c, true]);
    }
  });
});
