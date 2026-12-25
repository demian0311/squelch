import { describe, expect, it } from 'vitest';
import type { MeterMessage } from './api';
import { dayUse, FORGET_MS, heardAgo, hourOf, keepNamed, mergeMeters, metersSay, orderMeters, startMeters, timelinePath, updateNamed, useSay, type Meter, type Named } from './meters';

const NOON = new Date(2026, 11, 17, 12, 30).getTime();
const H = 3_600_000;
let id = 0;
const msg = (number: number, at_ms: number, reading = 100, snr_db = 10): MeterMessage => ({ id: ++id, at_ms, number, kind: 'gas', reading, snr_db });
const meter = (hours: Meter['hours']): Meter => ({ number: 1, kind: 'gas', reading: 0, at: NOON, msgs: [], hours });

describe('mergeMeters', () => {
  it('adds a message once, though each status repeats it', () => {
    const a = msg(1, NOON);
    const m1 = mergeMeters(new Map(), [a], {}, NOON);
    expect(m1.get(1)).toMatchObject({ reading: 100, at: NOON, msgs: [[NOON, 10]] });
    expect(mergeMeters(m1, [a], {}, NOON)).toBe(m1);
    const m2 = mergeMeters(m1, [a, msg(1, NOON + 5000, 102)], {}, NOON);
    expect(m2.get(1)!.msgs).toHaveLength(2);
    expect(m2.get(1)!.hours[hourOf(NOON)]).toEqual([100, 102]);
  });
  it('drops an unnamed meter not heard lately and keeps a named one', () => {
    let m = mergeMeters(new Map(), [msg(1, NOON), msg(2, NOON)], {}, NOON);
    const named: Named = { 2: keepNamed(m.get(2)!, 'Our gas') };
    m = mergeMeters(m, [msg(3, NOON + FORGET_MS)], named, NOON + FORGET_MS);
    expect([...m.keys()]).toEqual([2, 3]);
    expect(metersSay(m, NOON + FORGET_MS)).toBe('Listening for meters · 1 heard in the last 30 minutes');
  });
});

describe('named meters', () => {
  it('come back after a restart and are saved again when the reading moves', () => {
    const m = mergeMeters(new Map(), [msg(7, NOON)], {}, NOON);
    const named: Named = { 7: keepNamed(m.get(7)!, 'Our gas') };
    const back = startMeters(JSON.parse(JSON.stringify(named)));
    expect(back.get(7)).toMatchObject({ number: 7, reading: 100, msgs: [] });
    const same = mergeMeters(back, [msg(7, NOON + 60_000)], named, NOON);
    expect(updateNamed(named, same)).toBe(named);
    const moved = mergeMeters(same, [msg(7, NOON + 90_000, 101)], named, NOON);
    expect(updateNamed(named, moved)[7]).toMatchObject({ name: 'Our gas', reading: 101 });
  });
});

describe('orderMeters', () => {
  const map = mergeMeters(new Map(), [msg(1, NOON, 1, 5), msg(2, NOON, 1, 15), msg(3, NOON, 1, 9), msg(4, NOON, 1, 20)], {}, NOON);
  const named: Named = { 1: keepNamed(map.get(1)!, 'Our gas') };
  it('puts named first, then the strongest, without the hidden', () => {
    expect(orderMeters(map, named, { 4: { name: '', kind: 'gas' } })).toEqual({ named: [1], others: [2, 3] });
  });
  it('keeps its order while a row is open', () => {
    const held = orderMeters(map, {}, {});
    const more = mergeMeters(map, [msg(1, NOON + 1, 1, 30), msg(5, NOON + 1, 1, 30)], {}, NOON);
    expect(orderMeters(more, named, {}, held)).toEqual({ named: [], others: [4, 2, 3, 1, 5] });
  });
});

describe('dayUse', () => {
  const at = (h: number) => new Date(2026, 11, 17, h).getTime();
  it('counts each hour from the one before it, and marks what it cannot know', () => {
    const d = dayUse(meter({ [at(0) - H]: [90, 100], [at(0)]: [101, 102], [at(1)]: [102, 105], [at(5)]: [110, 111] }), NOON);
    expect(d.hours.slice(0, 7)).toEqual([2, 3, null, null, null, 1, null]);
    expect(d.hours[11]).toBeNull();
    expect(d.hours[12]).toBeUndefined();
    expect(d).toMatchObject({ units: 11, since: null });
    expect(useSay(d)).toBe('11 units used today');
  });
  it('says since when, if it started listening later', () => {
    const d = dayUse(meter({ [at(9)]: [10, 11] }), NOON);
    expect(d).toMatchObject({ units: 1, since: at(9) });
    expect(useSay(d)).toMatch(/^1 unit used since /);
  });
  it('does not go below zero when a reading rolls over', () => {
    expect(dayUse(meter({ [at(9)]: [99_999, 2] }), NOON).units).toBe(0);
  });
  it('says so when nothing was heard', () => expect(useSay(dayUse(meter({}), NOON))).toBe('Not heard today'));
});

it('draws a bar per message, newest at the right', () => {
  expect(timelinePath([[NOON - 60_000, 17], [NOON, 4]], NOON)).toBe('M840 1V0.00M900 1V0.80');
});
it('says how long ago', () => {
  expect([3, 25, 130, 7300, 90_000].map((s) => heardAgo(NOON - s * 1000, NOON))).toEqual(['just now', '20 s ago', '2 min ago', '2 h ago', '1 day ago']);
});
