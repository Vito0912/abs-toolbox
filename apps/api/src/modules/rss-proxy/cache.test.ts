import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RssAudioCache } from './cache.js';
import { removeCachedAudio } from './audio.js';
import type { CachedAudio } from './types.js';

vi.mock('./audio.js', () => ({ removeCachedAudio: vi.fn(async () => {}) }));
let cache: RssAudioCache;
function audio(path = '/temporary/audio'): CachedAudio {
  return { path, mime: 'audio/mp4', size: 100 };
}
beforeEach(() => {
  vi.useFakeTimers();
  cache = new RssAudioCache();
});
afterEach(async () => {
  await cache.close();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('RSS converted audio retention', () => {
  it('deletes zero-day audio as soon as its final reader releases it, while sharing concurrent conversion', async () => {
    const produce = vi.fn(async () => audio());
    const [first, second] = await Promise.all([
      cache.acquire('key', 'feed', 0, produce),
      cache.acquire('key', 'feed', 0, produce),
    ]);
    expect(produce).toHaveBeenCalledTimes(1);
    await first.release();
    expect(removeCachedAudio).not.toHaveBeenCalled();
    await second.release();
    expect(removeCachedAudio).toHaveBeenCalledTimes(1);
    await second.release();
    expect(removeCachedAudio).toHaveBeenCalledTimes(1);
    const next = await cache.acquire('key', 'feed', 0, produce);
    expect(produce).toHaveBeenCalledTimes(2);
    await next.release();
  });

  it('reuses a positive-duration cache and expires it even without another request', async () => {
    const produce = vi.fn(async () => audio());
    const first = await cache.acquire('key', 'feed', 1, produce);
    await first.release();
    const second = await cache.acquire('key', 'feed', 1, produce);
    await second.release();
    expect(produce).toHaveBeenCalledTimes(1);
    expect(removeCachedAudio).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(86_400_000);
    expect(removeCachedAudio).toHaveBeenCalledTimes(1);
  });

  it('never removes a file in use when it expires or the feed is edited', async () => {
    const first = await cache.acquire('old', 'feed', 1, async () => audio('/old/audio'));
    await cache.invalidate('feed');
    expect(removeCachedAudio).not.toHaveBeenCalled();
    const second = await cache.acquire('new', 'feed', 1, async () => audio('/new/audio'));
    await vi.advanceTimersByTimeAsync(86_400_000);
    expect(removeCachedAudio).not.toHaveBeenCalled();
    await first.release();
    expect(removeCachedAudio).toHaveBeenCalledWith(expect.objectContaining(audio('/old/audio')));
    await second.release();
    expect(removeCachedAudio).toHaveBeenCalledWith(expect.objectContaining(audio('/new/audio')));
  });

  it('retires conversions that finish after the feed was changed', async () => {
    let finish!: (value: CachedAudio) => void;
    const pending = cache.acquire(
      'key',
      'feed',
      7,
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await cache.invalidate('feed');
    finish(audio());
    const lease = await pending;
    expect(removeCachedAudio).not.toHaveBeenCalled();
    await lease.release();
    expect(removeCachedAudio).toHaveBeenCalledTimes(1);
  });

  it('chunks long retention timers instead of overflowing the Node timer limit', async () => {
    const lease = await cache.acquire('key', 'feed', 365, async () => audio());
    await lease.release();
    await vi.advanceTimersByTimeAsync(30 * 86_400_000);
    expect(removeCachedAudio).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(335 * 86_400_000);
    expect(removeCachedAudio).toHaveBeenCalledTimes(1);
  });
});
