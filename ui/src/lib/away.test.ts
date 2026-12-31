import { expect, test } from 'vitest';
import { radioSay, withTyped, type RadioRow } from './away';

const r = (over: Partial<RadioRow> = {}): RadioRow => ({ id: '1', name: 'Anchor', addr: 'anchor:7355', known: true, paired: true, answers: true, device: 'NESDR', on: true, listening: 0, fits: true, older: false, ...over });

test('a radio says what it is doing', () => {
  expect(radioSay(r())).toBe('NESDR');
  expect(radioSay(r({ listening: 2 }))).toBe('NESDR · 2 listening');
  expect(radioSay(r({ on: false, device: null }))).toBe('Resting until somebody listens');
  expect(radioSay(r({ answers: false }))).toBe('Does not answer');
  expect(radioSay(r({ listening: 2, older: true }))).toBe('NESDR · 2 listening · older Squelch, update it there');
  expect(radioSay(r({ fits: false }))).toContain('another version');
});

test('a typed radio is listed once', () => {
  const found = r({ listening: 3 });
  expect(withTyped([found], [r(), r({ id: '2' })])).toEqual([found, r({ id: '2' })]);
});
