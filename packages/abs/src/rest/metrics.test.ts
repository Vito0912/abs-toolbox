import { afterEach, describe, expect, it, vi } from 'vitest';
import { AbsRestClient } from './index.js';
import type { AbsMetricsSession } from './types.js';

const rest = new AbsRestClient('https://abs.test', 'admin');
function session(index: number): AbsMetricsSession {
  return {
    id: `s${index}`,
    userId: 'reader',
    updatedAt: index + 1,
    startedAt: index,
    timeListening: index,
  };
}
const history = Array.from({ length: 151 }, (_, index) => session(151 - index));
afterEach(() => vi.unstubAllGlobals());

function serveSessions(records: AbsMetricsSession[]) {
  const fetch = vi.fn(async (request: Request) => {
    const url = new URL(request.url);
    expect(url.pathname).toBe('/api/users/reader/listening-sessions');
    expect(url.searchParams.get('itemsPerPage')).toBe('100');
    const page = Number(url.searchParams.get('page'));
    return Response.json({
      total: records.length,
      sessions: records.slice(page * 100, (page + 1) * 100),
    });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('ABS metrics history and endpoint compatibility', () => {
  it('paginates the initial history and reads only recent pages for user events', async () => {
    const fetch = serveSessions(history);
    const baseline = await rest.metricsSessionHistory('reader');
    expect(baseline).toHaveLength(151);
    expect(fetch).toHaveBeenCalledTimes(2);
    const updated = [session(999), ...history];
    const incremental = serveSessions(updated);
    expect(await rest.metricsSessionHistory('reader', baseline)).toHaveLength(152);
    expect(incremental).toHaveBeenCalledTimes(1);
  });

  it('reconciles removals and refreshes an older session updated at the front of history', async () => {
    const removed = history.slice(0, -1);
    const fetch = serveSessions(removed);
    expect(await rest.metricsSessionHistory('reader', history)).toHaveLength(150);
    expect(fetch).toHaveBeenCalledTimes(2);
    const changed = { ...history[150]!, updatedAt: 10000, timeListening: 777 };
    const incremental = serveSessions([changed, ...history.slice(0, -1)]);
    const result = await rest.metricsSessionHistory('reader', history);
    expect(result[0]).toMatchObject({ id: changed.id, timeListening: 777 });
    expect(incremental).toHaveBeenCalledTimes(1);
  });

  it('forces complete reconciliation when no prior history is supplied, even when counts match', async () => {
    const records = [session(999), ...history.slice(1)];
    const fetch = serveSessions(records);
    expect(await rest.metricsSessionHistory('reader')).toHaveLength(151);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('rejects truncated pagination and another user’s session instead of reporting partial history', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (request: Request) =>
        Response.json({
          total: 151,
          sessions:
            new URL(request.url).searchParams.get('page') === '0' ? history.slice(0, 100) : [],
        }),
      ),
    );
    await expect(rest.metricsSessionHistory('reader')).rejects.toThrow(
      'pagination ended before total',
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ total: 1, sessions: [{ ...session(1), userId: 'someone-else' }] }),
      ),
    );
    await expect(rest.metricsSessionHistory('reader')).rejects.toThrow('unexpected session user');
  });

  it('cancels an in-flight metrics request through the collector abort signal', async () => {
    const controller = new AbortController();
    const client = new AbsRestClient('https://abs.test', 'admin', controller.signal);
    const fetch = vi.fn(
      (request: Request) =>
        new Promise<Response>((_resolve, reject) => {
          request.signal.addEventListener('abort', () => reject(new Error('cancelled')), {
            once: true,
          });
        }),
    );
    vi.stubGlobal('fetch', fetch);
    const outcome = client.metricsServerStats().then(
      () => false,
      () => true,
    );
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    controller.abort();
    expect(await outcome).toBe(true);
    expect(fetch.mock.calls[0]?.[0].signal.aborted).toBe(true);
  });

  it('normalizes actual imported ABS calendar variants and ignores negative optional playback positions', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (request: Request) => {
        if (new URL(request.url).pathname.endsWith('listening-stats'))
          return Response.json({
            totalTime: 300,
            days: { '2026-06-23': 100, '2026-06-23T14:27:38.000': 200 },
            dayOfWeek: { '7': 100, Sunday: 200 },
          });
        return Response.json({
          total: 1,
          sessions: [
            {
              id: 'legacy',
              userId: 'reader',
              startTime: -1,
              currentTime: -30,
              timeListening: 10,
              duration: 100,
              updatedAt: 123,
            },
          ],
        });
      }),
    );
    const stats = await rest.metricsUserListening('reader');
    expect(stats.days).toEqual({ '2026-06-23': 300 });
    expect(stats.dayOfWeek).toEqual({ Sunday: 300 });
    expect((await rest.metricsSessionHistory('reader'))[0]).toMatchObject({
      startTime: null,
      currentTime: null,
      timeListening: 10,
    });
  });

  it('treats unsupported stats endpoints separately from permission and payload errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 404 })),
    );
    expect(await rest.metricsServerStats()).toBeNull();
    expect(await rest.metricsYearStats(2026)).toBeNull();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 403 })),
    );
    await expect(rest.metricsServerStats()).rejects.toThrow('403');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ books: {} })),
    );
    await expect(rest.metricsServerStats()).rejects.toThrow('invalid data');
  });
});
