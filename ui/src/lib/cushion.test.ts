import { describe, expect, it } from 'vitest';
import { Cushion, STEP } from './cushion';
import { Packets } from './sound';

const FRAME = 0.02;
// a second holds whole waves, so it is worked out once: a sine per sample was most of these tests' time
const SECOND = Float32Array.from({ length: 48_000 }, (_, i) => Math.sin((i * 440 * 2 * Math.PI) / 48_000) * 0.5);

/** Plays 20 ms frames whose `n`th arrives at `arrive(n)`; the twin of the tests in crates/radio/src/cushion.rs. */
function play(c: Cushion, secs: number, arrive: (t: number) => number): Float32Array {
  const out = new Float32Array((secs + 5) * 48_000);
  let made = 0;
  let n = 0;
  let ready = 0;
  for (let tick = 0; tick < secs * 100; tick++) {
    const now = tick * 0.01;
    while (arrive(n * FRAME) <= now && n < secs / FRAME) {
      const from = (n * STEP) % SECOND.length;
      c.put(SECOND.slice(from, from + STEP), now);
      n++;
    }
    while (ready < now + 0.1) {
      const p = c.take(now, Math.max(0, ready - now));
      ready = Math.max(ready, now);
      if (!p) break;
      out.set(p, made);
      made += p.length;
      ready += p.length / 48_000;
    }
  }
  return out.subarray(0, made);
}

describe('the cushion', () => {
  it('starts soon and gathers a second without a break, at the same pitch', () => {
    const c = new Cushion();
    const out = play(c, 40, (t) => t);
    expect(c.health(40, 0).breaks).toBe(0);
    expect(Math.abs(c.held - 0.9)).toBeLessThan(0.1);
    let steepest = 0;
    let waves = 0;
    for (let i = 241; i < out.length; i++) {
      steepest = Math.max(steepest, Math.abs(out[i] - out[i - 1]));
      if (out[i - 1] < 0 && out[i] >= 0) waves++;
    }
    expect(steepest).toBeLessThan(0.5 * 0.0576 * 1.15);
    expect(Math.abs((waves * 48_000) / out.length - 440)).toBeLessThan(1.5);
  });
  it('does not let a stall be heard once enough is held', () => {
    const c = new Cushion();
    play(c, 60, (t) => (t >= 35 && t < 35.8 ? 35.8 : t));
    expect(c.health(60, 0).breaks).toBe(0);
    expect(c.target(60)).toBeCloseTo(1.1, 1);
  });
  it('does not read a slow start as a weak link', () => {
    const c = new Cushion();
    play(c, 30, (t) => (t >= 0.3 && t < 1.5 ? 1.5 : t));
    expect(c.health(30, 0).weak).toBe(false);
    expect(c.target(30)).toBe(1);
  });
  it('comes nearer to live on a calm link', () => {
    const c = new Cushion();
    play(c, 400, (t) => t);
    expect(c.target(400)).toBe(0.5);
    expect(c.held).toBeLessThan(0.65);
  });
  it('drops what is too old after being gone', () => {
    const c = new Cushion();
    play(c, 60, (t) => (t >= 40 && t < 50 ? 50 : t));
    expect(c.health(60, 0)).toMatchObject({ breaks: 1, weak: true });
    expect(c.held).toBeLessThan(1.7);
  });
  it('starts over at a cut', () => {
    const c = new Cushion();
    play(c, 5, (t) => t);
    c.cut();
    expect(c.held).toBe(0);
    expect(c.take(5, 0)).toBeNull();
    expect(c.health(5, 0).breaks).toBe(0);
  });
});

it('packets come out whole, however the stream is cut', () => {
  const all = [0, 3, 0, 7, 8, 9, 2, 0, 0, 1, 2, 0, 5, 6];
  const p = new Packets();
  const got = all.flatMap((b) => p.push(Uint8Array.of(b)));
  expect(got.map((g) => [g.kind, ...g.body])).toEqual([[0, 7, 8, 9], [2], [1, 5, 6]]);
  expect(new Packets().push(Uint8Array.from(all))).toEqual(got);
});
