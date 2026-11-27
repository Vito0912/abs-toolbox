import { afterEach, describe, expect, it, vi } from 'vitest';
import { scanFetch, withAbsScanCache } from './scan-cache.js';

afterEach(() => vi.unstubAllGlobals());

describe('shared ABS scan inventory', () => {
  it('coalesces matching inventory requests in one batch and returns reusable bodies', async () => {
    const fetch = vi.fn(async () => Response.json({ results: ['book'] }));
    vi.stubGlobal('fetch', fetch);
    await withAbsScanCache(async () => {
      const request = new Request('https://abs.test/api/libraries/library/items?page=0', {
        headers: { authorization: 'Bearer admin' },
      });
      const responses = await Promise.all([scanFetch(request), scanFetch(request)]);
      expect(await responses[0]!.json()).toEqual({ results: ['book'] });
      expect(await responses[1]!.json()).toEqual({ results: ['book'] });
      expect(fetch).toHaveBeenCalledTimes(1);
    });
    await withAbsScanCache(() =>
      scanFetch(
        new Request('https://abs.test/api/libraries/library/items?page=0', {
          headers: { authorization: 'Bearer admin' },
        }),
      ),
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('keeps credentials isolated and never caches transfer verification or user data', async () => {
    const fetch = vi.fn(async () => Response.json({}));
    vi.stubGlobal('fetch', fetch);
    await withAbsScanCache(async () => {
      for (const token of ['alice', 'bob'])
        await scanFetch(
          new Request('https://abs.test/api/libraries/library/items', {
            headers: { authorization: token },
          }),
        );
      for (const path of ['/api/items/book?expanded=1', '/api/me', '/api/sessions']) {
        await scanFetch(new Request(`https://abs.test${path}`));
        await scanFetch(new Request(`https://abs.test${path}`));
      }
    });
    expect(fetch).toHaveBeenCalledTimes(8);
  });
});
