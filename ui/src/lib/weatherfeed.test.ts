import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FRESH_MS, KEEP_MS } from './rain';
import { follow } from './weatherfeed';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('document', { hidden: false });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('shows, keeps through a short loss, gives up, and comes back by itself', async () => {
  let up = true;
  let kept: { got: number } | null = null;
  const seen: string[] = [];
  const stop = follow({
    kept: () => (kept && Date.now() - kept.got < KEEP_MS ? kept : null),
    load: async () => (up ? (kept = { got: Date.now() }) : null),
    show: () => seen.push('show'),
    waiting: () => seen.push('waiting'),
    lost: () => seen.push('lost'),
  });
  await vi.advanceTimersByTimeAsync(1000);
  expect(seen).toEqual(['waiting', 'show']);
  up = false;
  await vi.advanceTimersByTimeAsync(FRESH_MS + 60_000);
  expect(seen).toEqual(['waiting', 'show']);
  await vi.advanceTimersByTimeAsync(KEEP_MS);
  expect(seen).toContain('lost');
  up = true;
  await vi.advanceTimersByTimeAsync(61_000);
  expect(seen.at(-1)).toBe('show');
  const n = seen.length;
  stop();
  await vi.advanceTimersByTimeAsync(KEEP_MS);
  expect(seen.length).toBe(n);
});
