import { describe, expect, it } from 'vitest';
import { aboveOf, kindOf, KINDS, LIVERIES, lookOf, sideOf } from './planeart';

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
    for (const kind of KINDS) for (const airline of ['', ...Object.keys(LIVERIES)]) for (const l of [...sideOf({ kind, airline }), ...aboveOf({ kind, airline })]) {
      expect(l.d, `${kind} ${airline}`).toMatch(/^M[^N]*$/);
      expect(l.fill, `${kind} ${airline}`).toMatch(/^#/);
    }
  });
  it('gives every kind its own look', () => {
    expect(new Set(KINDS.map((kind) => JSON.stringify(sideOf({ kind, airline: '' })))).size).toBe(KINDS.length);
    expect(new Set(KINDS.map((kind) => JSON.stringify(aboveOf({ kind, airline: '' })))).size).toBe(KINDS.length);
  });
});
