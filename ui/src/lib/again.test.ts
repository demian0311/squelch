import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AGAIN_MS, askUntil } from './again';

describe('askUntil', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('asks again until there is an answer, then stops', async () => {
    const ask = vi.fn().mockRejectedValueOnce('no network').mockRejectedValueOnce('no network').mockResolvedValue(null);
    const said: unknown[] = [];
    askUntil(ask, (v) => said.push(v), (why) => said.push(why));
    await vi.advanceTimersByTimeAsync(AGAIN_MS * 5);
    expect(said).toEqual(['no network', 'no network', null]);
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it('says and asks nothing after it is stopped', async () => {
    const ask = vi.fn().mockRejectedValue('no network');
    const said = vi.fn();
    askUntil(ask, said, said)();
    await vi.advanceTimersByTimeAsync(AGAIN_MS * 2);
    expect(said).not.toHaveBeenCalled();
    expect(ask).toHaveBeenCalledTimes(1);
  });
});
