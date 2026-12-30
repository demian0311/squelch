import { describe, expect, it } from 'vitest';
import { aboveOf, kindOf, KINDS, lookOf, outlineOf, sideOf } from './planeart';
import { DRAWN_CODES, hasLivery, liveryOf } from './liveries';
import { outline } from './shadow';
import logoColours from './logocolours.json';

describe('kindOf', () => {
  it('knows every type in the owner\'s log of 2026-12, whatever size the plane sends', () => {
    const heard: Record<string, string> = {
      narrow: 'B38M B738 A21N E75L B739 B737 A319 A320 B752 B39M A321 BCS3',
      regional: 'CRJ2 CRJ7',
      business: 'CL35 CL30 C700 GLF4 GLEX FA7X C68A C560 GLF6 GL7T GA5C',
      wide: 'B772 B789 B764 B763 MD11',
      turboprop: 'PC12 BE20 P46T P180',
      high: 'C172 T206',
      low: 'P28A SR22 S22T PA44 P28B LGEZ RC3',
    };
    for (const [kind, types] of Object.entries(heard)) for (const t of types.split(' ')) expect(kindOf(t, null), t).toBe(kind);
  });
  it('tells look-alike codes apart', () => {
    expect(kindOf('C17', null)).toBe('wide');
    expect(kindOf('C172', null)).toBe('high');
    expect(kindOf('C130', null)).toBe('turboprop');
    expect(kindOf('BE40', null)).toBe('business');
    expect(kindOf('BE36', null)).toBe('low');
    expect(kindOf('BE20', null)).toBe('turboprop');
    expect(kindOf('C208', null)).toBe('turboprop');
    expect(kindOf('A109', null)).toBe('heli');
    expect(kindOf('B06', null)).toBe('heli');
    expect(kindOf('E55P', null)).toBe('business');
  });
  it('falls back to the size, then to the airline, then to nothing', () => {
    expect(kindOf(undefined, 'Heavy')).toBe('wide');
    expect(kindOf('ZZZZ', 'Light')).toBe('high');
    expect(kindOf(undefined, null, true)).toBe('narrow');
    expect(kindOf(undefined, null)).toBe('unknown');
  });
});

describe('lookOf', () => {
  it('reads the airline off the callsign, never off a tail number', () => {
    expect(lookOf({ callsign: 'UAL2128', category: 'Large' }, 'B738')).toEqual({ kind: 'narrow', airline: 'UAL' });
    expect(lookOf({ callsign: 'N45941', category: 'Light' }, 'C152')).toEqual({ kind: 'high', airline: '' });
    expect(lookOf({ callsign: 'ZZZ12', category: null })).toEqual({ kind: 'unknown', airline: '' });
    expect(lookOf({ callsign: null, category: null })).toEqual({ kind: 'unknown', airline: '' });
  });
});

describe('the drawings', () => {
  it('has both views of every kind in every livery', () => {
    for (const kind of KINDS) for (const airline of ['', ...DRAWN_CODES]) for (const l of [...sideOf({ kind, airline }), ...aboveOf({ kind, airline })]) {
      expect(l.d, `${kind} ${airline}`).toMatch(/^M[^N]*$/);
      expect(l.fill, `${kind} ${airline}`).toMatch(/^#/);
    }
  });
  it('gives every kind its own look', () => {
    expect(new Set(KINDS.map((kind) => JSON.stringify(sideOf({ kind, airline: '' })))).size).toBe(KINDS.length);
    expect(new Set(KINDS.map((kind) => JSON.stringify(aboveOf({ kind, airline: '' })))).size).toBe(KINDS.length);
  });
});

describe('aboveOf', () => {
  /** Twice the area inside each closed piece of a path, above 0 when it runs clockwise on screen. */
  const turns = (d: string) =>
    d.split(/(?=M)/).map((piece) => {
      const pts: [number, number][] = [];
      let [x, y] = [0, 0];
      for (const [, c, args] of piece.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
        const v = (args.match(/-?[\d.]+/g) ?? []).map(Number);
        if (c === 'H') x = v[0];
        else if (c === 'V') y = v[0];
        else if (c === 'h') x += v[0];
        else if (c === 'v') y += v[0];
        else if ('MLCQ'.includes(c)) {
          for (let i = 0; i < v.length; i += 2) pts.push(([x, y] = [v[i], v[i + 1]]));
          continue;
        } else if (c === 'Z' || c === 'z') continue;
        else throw new Error(`unknown ${c}`);
        pts.push([x, y]);
      }
      return pts.reduce((a, [px, py], i) => a + px * pts[(i + 1) % pts.length][1] - pts[(i + 1) % pts.length][0] * py, 0);
    });
  it('runs every shape the same way round, so none cuts a hole in the outline', () => {
    for (const kind of KINDS) for (const airline of ['', ...DRAWN_CODES]) for (const climb of [null, 'climb', 'descend'] as const) for (const a of turns(outlineOf({ kind, airline }, climb))) expect(a, `${kind} ${airline} ${climb}`).toBeGreaterThan(0);
  });
  it('tips a climbing plane nose up and a descending one nose down, and leaves a level or unknown one flat', () => {
    const look = { kind: 'narrow', airline: '' } as const;
    const tailplane = (climb: 'climb' | 'descend' | 'level' | null) => Math.max(...outline(aboveOf(look, climb)[2].d).map(([x]) => x));
    expect(tailplane('climb')).toBeLessThan(tailplane(null) * 0.9);
    expect(tailplane('descend')).toBeGreaterThan(tailplane(null) * 1.1);
    expect(aboveOf(look, 'level')).toBe(aboveOf(look));
    expect(aboveOf(look, 'climb')).toBe(aboveOf(look, 'climb'));
  });
});

describe('liveries', () => {
  it('gives an airline that flies for one other the other\'s paint', () => {
    expect(liveryOf('ENY')).toBe(liveryOf('AAL'));
    expect(liveryOf('EJU')).toBe(liveryOf('EZY'));
  });
  it('takes a logo\'s colours for an airline not drawn by hand, and never for one that is', () => {
    const codes = Object.entries(logoColours as Record<string, string[]>);
    expect(codes.length).toBeGreaterThan(100);
    for (const [code, colours] of codes) {
      expect(DRAWN_CODES, code).not.toContain(code);
      expect(colours.every((c) => /^#[0-9a-f]{6}$/.test(c)), code).toBe(true);
      expect(liveryOf(code)?.tail, code).toContain(colours[0]);
    }
  });
  it('knows nothing of a code nobody has', () => {
    expect(hasLivery('ZZZ')).toBe(false);
    expect(liveryOf('ZZZ')).toBeNull();
  });
});
