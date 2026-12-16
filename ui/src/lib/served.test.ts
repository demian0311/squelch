import { describe, expect, it, vi } from 'vitest';
import { Commands, decodeServed, soundAt } from './served';
import { parseState, splitState } from './store';

function body(extra: object | null, pcm: number[], status: object) {
  const e = extra ? new TextEncoder().encode(JSON.stringify(extra)) : new Uint8Array();
  const s = new TextEncoder().encode(JSON.stringify(status));
  const buf = new ArrayBuffer(12 + e.length + pcm.length * 2 + s.length);
  const v = new DataView(buf);
  v.setUint32(0, e.length, true);
  new Uint8Array(buf, 4).set(e);
  let at = 4 + e.length;
  v.setUint32(at, pcm.length * 2, true);
  at += 4;
  pcm.forEach((x, i) => v.setInt16(at + i * 2, x, true));
  at += pcm.length * 2;
  v.setUint32(at, s.length, true);
  new Uint8Array(buf, at + 4).set(s);
  return buf;
}

describe('a pull from the radio', () => {
  it('reads the changes, the sound at an odd place, and the feed after them', () => {
    const d = decodeServed<{ a: number }>(body({ shared: { squelch: 9 } }, [1, -2, 32767], { a: 1 }));
    expect(d.extra.shared).toEqual({ squelch: 9 });
    expect([...d.sound]).toEqual([1, -2, 32767]);
    expect(d.status).toEqual({ a: 1 });
    expect(decodeServed(body(null, [], { a: 1 })).extra).toEqual({});
  });
});

describe('commands to the radio', () => {
  const settle = () => new Promise((r) => setTimeout(r, 0));
  it('go in order, a newer value replacing one still waiting', async () => {
    const sent: [string, unknown][] = [];
    const c = new Commands(async (n, a) => void sent.push([n, a]));
    c.send('set_mode', 1);
    c.send('tune', 1);
    c.send('tune', 2);
    c.release(true);
    await settle();
    expect(sent).toEqual([['set_mode', 1], ['tune', 2]]);
  });
  it('joining a tuned radio sends what the page wants decoded and nothing that sets it', async () => {
    const post = vi.fn(async () => null);
    const c = new Commands(post);
    c.send('set_squelch', 12);
    c.send('set_cw', true);
    c.release(false);
    await settle();
    expect(post.mock.calls).toEqual([['set_cw', true]]);
    // the radio forgot the page: its wants go out again
    c.held = true;
    c.release(false);
    await settle();
    expect(post).toHaveBeenCalledTimes(2);
  });
  it('a status from before a tune is known as old, and a drag of the view makes none', async () => {
    let now = 0;
    const c = new Commands(async () => null, () => false, () => now);
    c.release(true);
    expect(c.moving).toBe(false);
    await c.send('tune', { centerHz: 1, tunedHz: 5 });
    expect(c.moving).toBe(true);
    now = 1000;
    expect(c.moving).toBe(false);
    await c.send('tune', { centerHz: 2, tunedHz: 5 });
    expect(c.moving).toBe(false);
    c.movedTo(9);
    await c.send('tune', { centerHz: 2, tunedHz: 9 });
    expect(c.moving).toBe(false);
  });
  it('a following page sets nothing', async () => {
    const post = vi.fn(async () => null);
    const c = new Commands(post, () => true);
    c.release(false);
    await c.send('tune', 1);
    expect(post).not.toHaveBeenCalled();
  });
});

it('sound plays on without a gap, starts again after one, and late sound is dropped', () => {
  expect(soundAt(10, 10.2)).toBe(10.2);
  expect(soundAt(10, 3)).toBeGreaterThan(10.1);
  expect(soundAt(10, 12)).toBeNull();
});

it('the layout stays in the browser and the rest goes to the radio', () => {
  const all = { rail: true, lastHz: { fm: 1 }, gone: undefined };
  expect(splitState(all, ['rail', 'lastHz', 'gone'])).toEqual({ radio: { lastHz: { fm: 1 }, gone: null }, here: true });
  expect(parseState({ a: 1 })).toEqual({ a: 1 });
});
