import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { AbsRestClient } from '@abs-toolbox/abs/rest';
import {
  openDatabase,
  SqliteAbsMetricsRepository,
  SqliteServerRepository,
  EncryptedSecretRepository,
} from '@abs-toolbox/database';
import { InProcessDomainEventBus } from '@abs-toolbox/automation/events';
import { AbsMetricsService } from './service.js';
import { renderMetrics } from './collector.js';

const token = 'test-scrape-token-with-at-least-32-characters';
const annualStats = {
  numListeningSessions: 3,
  numBooksAdded: 4,
  numAuthorsAdded: 2,
  totalBooksAddedSize: 2048,
  totalBooksAddedDuration: 3600,
  totalBooksSize: 4096,
  totalBooksDuration: 7200,
  totalListeningTime: 1200,
  numBooks: 12,
  topAuthors: [{ name: 'Writer', time: 800 }],
  topNarrators: [{ name: 'Narrator', time: 500 }],
  topGenres: [{ genre: 'Fantasy', time: 1200 }],
};
const responses: Record<string, unknown> = {
  '/api/stats/server': {
    books: { numItems: 12, totalSize: 4096, numAudioFiles: 15 },
    podcasts: { numItems: 2, totalSize: 1024, numAudioFiles: 7 },
    total: { numItems: 14, totalSize: 5120, numAudioFiles: 22 },
  },
  [`/api/stats/year/${new Date().getUTCFullYear()}`]: annualStats,
  [`/api/stats/year/${new Date().getUTCFullYear() - 1}`]: annualStats,
  '/api/libraries': { libraries: [{ id: 'library', name: 'Books' }] },
  '/api/libraries/library/stats': {
    totalItems: 12,
    totalDuration: 120,
    totalSize: 1024,
    numAudioTrack: 5,
  },
  '/api/libraries/library/filterdata': {
    authors: [{ id: 'author', name: 'Writer' }],
    series: [{ id: 'series', name: 'Series' }],
    genres: ['Fantasy'],
    tags: [],
    narrators: [],
    publishers: [],
    languages: ['English'],
    publishedDecades: [],
  },
  '/api/users': {
    users: [{ id: 'user', username: 'Reader', type: 'user', lastSeen: 20000, isActive: true }],
  },
  '/api/users/user': {
    id: 'user',
    username: 'Reader',
    type: 'user',
    lastSeen: 20000,
    isActive: true,
  },
  '/api/users/online': {
    usersOnline: [{ id: 'user' }],
    openSessions: [{ id: 'session', userId: 'user', currentTime: 42 }],
  },
  '/api/users/user/listening-stats': { totalTime: 1200, numItems: 2 },
  '/api/users/user/listening-sessions': {
    total: 3,
    sessions: [
      { id: 'session', userId: 'user', startedAt: 10000, updatedAt: 20000, timeListening: 50 },
      { id: 'older', userId: 'user', startedAt: 5000, updatedAt: 9000, timeListening: 20 },
      { id: 'oldest', userId: 'user', startedAt: 1000, updatedAt: 4000, timeListening: 10 },
    ],
  },
};

async function setup() {
  const database = await openDatabase(':memory:');
  const servers = new SqliteServerRepository(database.db);
  const secretId = await new EncryptedSecretRepository(database.db, Buffer.alloc(32, 1)).save(
    'abs-token',
  );
  const server = await servers.create({
    name: 'Home',
    url: 'https://abs.test',
    adminSecretId: secretId,
    adminAbsUserId: 'admin',
  });
  const bus = new InProcessDomainEventBus();
  const repository = new SqliteAbsMetricsRepository(database.db);
  const connected = vi.fn(() => true);
  const rest = new AbsRestClient('https://abs.test', 'abs-token');
  const service = new AbsMetricsService(
    repository,
    servers,
    { adminRestClient: async () => rest, isConnected: connected },
    bus,
  );
  await service.start();
  const connection = () =>
    bus.publish({
      type: 'toolbox.abs.connection.changed',
      serverId: server.id,
      connectionKind: 'admin',
      userId: 'admin',
      connected: true,
      occurredAt: new Date().toISOString(),
    });
  const event = (eventName: string, payload: unknown = {}) =>
    bus.publish({
      type: 'abs.socket.event',
      serverId: server.id,
      connectionKind: 'admin',
      socketUserId: 'admin',
      eventName,
      payload,
      validation: 'valid',
      occurredAt: new Date().toISOString(),
    });
  return { database, servers, server, repository, bus, connected, service, connection, event };
}

let context: Awaited<ReturnType<typeof setup>>;
let fetchMock: Mock<(request: Request) => Promise<Response>>;
beforeEach(async () => {
  vi.useFakeTimers();
  fetchMock = vi.fn(async (request: Request) => {
    const path = new URL(request.url).pathname;
    if (!(path in responses)) {
      return new Response(null, { status: 404 });
    }
    return Response.json(responses[path]);
  });
  vi.stubGlobal('fetch', fetchMock);
  context = await setup();
});
afterEach(async () => {
  await context.service.stop();
  await context.database.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
async function flush() {
  await vi.advanceTimersByTimeAsync(1100);
}
async function enable(scanMode: 'on-boot' | 'on-reconnect' | 'interval' = 'on-reconnect') {
  await context.service.save({
    enabled: true,
    scrapeToken: token,
    scanMode,
    scanIntervalMinutes: 1,
  });
  await flush();
}

describe('ABS metrics exporter', () => {
  it('defaults disabled without network traffic, validates tokens and persists settings without plaintext credentials', async () => {
    expect(await context.service.state()).toMatchObject({
      enabled: false,
      scanMode: 'on-reconnect',
      tokenConfigured: false,
    });
    await context.connection();
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await context.service.export(undefined)).status).toBe(404);
    await expect(context.service.save({ enabled: true })).rejects.toThrow('scrape token');
    await enable();
    expect((await context.service.export(undefined)).status).toBe(401);
    expect((await context.service.export('Bearer incorrect')).status).toBe(401);
    expect(JSON.stringify(await context.repository.settings())).not.toContain(token);
    expect(JSON.stringify(await context.service.state())).not.toContain(token);
  });

  it('exports ABS library, metadata, user, session and timestamp metrics', async () => {
    await enable();
    const result = await context.service.export(`Bearer ${token}`);
    expect(result.status).toBe(200);
    for (const metric of [
      'audiobookshelf_library_items',
      'audiobookshelf_authors',
      'audiobookshelf_series',
      'audiobookshelf_users',
      'audiobookshelf_active_sessions',
      'audiobookshelf_user_last_online_timestamp_seconds',
      'audiobookshelf_user_last_session_started_timestamp_seconds',
      'audiobookshelf_user_listening_seconds',
    ]) {
      expect(result.body).toContain(metric);
    }
    expect(result.body).toMatch(/audiobookshelf_library_items\{[^\n]+\} 12/);
    expect(result.body).toMatch(/audiobookshelf_user_last_online_timestamp_seconds\{[^\n]+\} 20/);
    expect(result.body).not.toContain('abs-token');
    expect((await context.service.state()).servers[0]?.error).toBeNull();
  });

  it('coalesces events and refreshes affected groups, including admin user_stream_update', async () => {
    await enable();
    fetchMock.mockClear();
    await context.event('user_added');
    await context.event('user_added');
    await flush();
    const paths = fetchMock.mock.calls.map(([request]) => new URL(request.url).pathname);
    expect(paths).not.toContain('/api/libraries');
    expect(paths.filter((path) => path === '/api/users/user/listening-stats')).toHaveLength(1);
    fetchMock.mockClear();
    await context.event('item_removed');
    await flush();
    expect(fetchMock.mock.calls.map(([request]) => new URL(request.url).pathname)).not.toContain(
      '/api/users',
    );
    fetchMock.mockClear();
    await context.event('user_stream_update');
    await flush();
    expect(fetchMock.mock.calls.map(([request]) => new URL(request.url).pathname)).toContain(
      '/api/users/online',
    );
  });

  it('refreshes only the affected user listening history when the socket supplies an ID', async () => {
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (request: Request) => {
      const path = new URL(request.url).pathname;
      if (path === '/api/users') {
        return Response.json({
          users: [
            { id: 'user', username: 'Reader', type: 'user' },
            { id: 'other', username: 'Other Reader', type: 'user' },
          ],
        });
      }
      if (path === '/api/users/other') {
        return Response.json({ id: 'other', username: 'Other Reader', type: 'user' });
      }
      if (path === '/api/users/other/listening-stats') {
        return Response.json({ totalTime: 100 });
      }
      if (path === '/api/users/other/listening-sessions') {
        return Response.json({ total: 0, sessions: [] });
      }
      return original(request);
    });
    await enable();
    fetchMock.mockClear();
    await context.event('user_stream_update', { id: 'user' });
    await flush();
    const paths = fetchMock.mock.calls.map(([request]) => new URL(request.url).pathname);
    expect(paths).toContain('/api/users/user/listening-stats');
    expect(paths).not.toContain('/api/users/other/listening-stats');
    expect((await context.service.export(`Bearer ${token}`)).body).toMatch(
      /audiobookshelf_user_listening_seconds\{[^\n]+user_id="other"[^\n]+\} 100/,
    );
  });

  it('accepts both ABS audio-track field names and empty-library nullable aggregates', async () => {
    await enable();
    expect((await context.service.export(`Bearer ${token}`)).body).toMatch(
      /audiobookshelf_library_audio_tracks\{[^\n]+\} 5/,
    );
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (request: Request) => {
      if (new URL(request.url).pathname.endsWith('/stats')) {
        return Response.json({
          totalItems: 0,
          numAudioTracks: 7,
          totalDuration: null,
          totalSize: null,
        });
      }
      return original(request);
    });
    await context.event('item_removed');
    await flush();
    expect((await context.service.state()).servers[0]?.error).toBeNull();
    const exported = (await context.service.export(`Bearer ${token}`)).body;
    expect(exported).toMatch(/audiobookshelf_library_audio_tracks\{[^\n]+\} 7/);
    expect(exported).not.toContain('audiobookshelf_library_size_bytes');
  });

  it('refreshes on reconnect by default but respects boot-only and periodic modes', async () => {
    await enable();
    await context.connection();
    await flush();
    fetchMock.mockClear();
    await context.connection();
    await flush();
    expect(fetchMock).toHaveBeenCalled();
    await enable('on-boot');
    fetchMock.mockClear();
    await context.connection();
    await vi.advanceTimersByTimeAsync(61000);
    expect(fetchMock).not.toHaveBeenCalled();
    await enable('interval');
    fetchMock.mockClear();
    await vi.advanceTimersByTimeAsync(61000);
    expect(fetchMock).toHaveBeenCalled();
  });

  it('preserves previous samples on failure and removes stale series on successful refresh', async () => {
    await enable();
    fetchMock.mockImplementation(async () => new Response(null, { status: 500 }));
    await context.service.sync();
    await flush();
    expect((await context.service.state()).servers[0]?.error).toContain('HTTP 500');
    expect((await context.service.export(`Bearer ${token}`)).body).toContain(
      'audiobookshelf_library_items',
    );
    fetchMock.mockImplementation(async (request: Request) =>
      Response.json(
        new URL(request.url).pathname === '/api/users'
          ? { users: [] }
          : responses[new URL(request.url).pathname],
      ),
    );
    await context.event('user_removed');
    await flush();
    expect((await context.service.export(`Bearer ${token}`)).body).not.toContain(
      'audiobookshelf_user_last_online_timestamp_seconds',
    );
    expect((await context.service.state()).servers[0]?.error).toContain('HTTP 500');
    await context.event('item_updated');
    await flush();
    expect((await context.service.state()).servers[0]?.error).toBeNull();
    await context.service.save({ enabled: false });
    fetchMock.mockClear();
    await context.event('user_added');
    await context.connection();
    await vi.advanceTimersByTimeAsync(120000);
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await context.service.export(`Bearer ${token}`)).status).toBe(404);
  });

  it('defers disconnected servers and never fetches ABS while scraping cached metrics', async () => {
    context.connected.mockReturnValue(false);
    await enable();
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await context.service.state()).servers[0]?.pending).toBe(true);
    context.connected.mockReturnValue(true);
    await context.connection();
    await flush();
    expect(fetchMock).toHaveBeenCalled();
    fetchMock.mockClear();
    await context.service.export(`Bearer ${token}`);
    await context.service.export(`Bearer ${token}`);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('restores persisted settings after restart and rebuilds samples on the first connection', async () => {
    await enable('on-boot');
    await context.service.stop();
    const service = new AbsMetricsService(
      context.repository,
      context.servers,
      {
        adminRestClient: async () => new AbsRestClient('https://abs.test', 'abs-token'),
        isConnected: context.connected,
      },
      context.bus,
    );
    context.service = service;
    await service.start();
    expect(await service.state()).toMatchObject({
      enabled: true,
      scanMode: 'on-boot',
      tokenConfigured: true,
    });
    fetchMock.mockClear();
    await context.connection();
    await flush();
    expect(fetchMock).toHaveBeenCalled();
    expect((await service.export(`Bearer ${token}`)).body).toContain(
      'audiobookshelf_library_items',
    );
  });

  it('serves cached UI statistics only when enabled and loads item details only for the selected user', async () => {
    expect(await context.service.data()).toEqual({ enabled: false, servers: [] });
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (request: Request) => {
      if (new URL(request.url).pathname === '/api/users/user') {
        return Response.json({
          id: 'user',
          username: 'Reader',
          type: 'user',
          lastSeen: 20000,
          mediaProgress: [
            {
              libraryItemId: 'book',
              isFinished: false,
              progress: 0.5,
              currentTime: 100,
              duration: 200,
              displayTitle: 'Book title',
            },
          ],
        });
      }
      if (new URL(request.url).pathname === '/api/users/user/listening-stats') {
        return Response.json({
          totalTime: 1200,
          items: { book: { timeListening: 500, mediaMetadata: { title: 'Book title' } } },
        });
      }
      return original(request);
    });
    await enable();
    fetchMock.mockClear();
    const summary = await context.service.data();
    expect(summary.servers[0]?.name).toBe('Home');
    expect(
      summary.servers[0]?.groups
        .flatMap((group) => group.samples)
        .some((sample) => sample.name === 'audiobookshelf_user_last_online_timestamp_seconds'),
    ).toBe(true);
    expect(
      summary.servers[0]?.groups
        .flatMap((group) => group.samples)
        .some((sample) => sample.labels?.item_id),
    ).toBe(false);
    const detailed = await context.service.data(context.server.id, 'user');
    expect(
      detailed.servers[0]?.groups
        .flatMap((group) => group.samples)
        .some((sample) => sample.labels?.item_id === 'book'),
    ).toBe(true);
    const other = await context.service.data(context.server.id, 'someone-else');
    expect(
      other.servers[0]?.groups
        .flatMap((group) => group.samples)
        .some((sample) => sample.labels?.user_id),
    ).toBe(false);
    expect((await context.service.data('missing-server', 'user')).servers).toEqual([]);
    expect(JSON.stringify(detailed)).not.toContain(token);
    expect(
      detailed.servers[0]?.groups
        .flatMap((group) => group.samples)
        .some((sample) =>
          /daily_|monthly_|year_|last_session_|user_listening_seconds/.test(sample.name),
        ),
    ).toBe(false);
    expect((await context.service.export(`Bearer ${token}`)).body).toContain(
      'audiobookshelf_user_listening_seconds',
    );
    expect(fetchMock).not.toHaveBeenCalled();
    await context.service.save({ enabled: false });
    expect(await context.service.data(context.server.id, 'user')).toEqual({
      enabled: false,
      servers: [],
    });
  });

  it('accepts nullable legacy listening records rather than dropping all user statistics', async () => {
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (request: Request) => {
      const path = new URL(request.url).pathname;
      if (path === '/api/users/user/listening-stats') {
        return Response.json({
          totalTime: 0,
          items: { null: { id: null, timeListening: null, mediaMetadata: null } },
        });
      }
      if (path === '/api/users/user/listening-sessions') {
        return Response.json({
          total: 1,
          sessions: [
            {
              id: 'legacy',
              userId: 'user',
              duration: null,
              currentTime: -30,
              startedAt: null,
              updatedAt: null,
              startTime: -1,
              timeListening: null,
            },
          ],
        });
      }
      return original(request);
    });
    await enable();
    expect((await context.service.state()).servers[0]?.error).toBeNull();
    const exported = (await context.service.export(`Bearer ${token}`)).body;
    expect(exported).toContain('audiobookshelf_user_last_online_timestamp_seconds');
    expect(exported).toContain('audiobookshelf_user_sessions');
    expect((await context.service.data()).servers[0]?.userErrors).toEqual([]);
  });

  it('updates live profiles and sessions while listening history is still loading', async () => {
    const original = fetchMock.getMockImplementation()!;
    let completeHistory!: (response: Response) => void;
    fetchMock.mockImplementation(async (request: Request) => {
      if (new URL(request.url).pathname.endsWith('/listening-sessions') && !completeHistory) {
        return new Promise<Response>((resolve) => {
          completeHistory = resolve;
        });
      }
      return original(request);
    });
    try {
      await enable();
      expect(completeHistory).toBeTypeOf('function');
      const data = await context.service.data();
      expect(
        data.servers[0]?.groups.find((group) => group.name === 'profiles')?.samples.length,
      ).toBeGreaterThan(0);
      expect((await context.service.state()).servers[0]?.lastSync).toBeTruthy();
      fetchMock.mockClear();
      await context.event('user_stream_update', { id: 'user' });
      await flush();
      const paths = fetchMock.mock.calls.map(([request]) => new URL(request.url).pathname);
      expect(paths).toContain('/api/users/online');
      expect(paths).toContain('/api/users/user');
      expect(paths).not.toContain('/api/users/user/listening-sessions');
    } finally {
      completeHistory?.(Response.json({ total: 0, sessions: [] }));
      await flush();
    }
  });

  it('keeps healthy users available and reports a failed user instead of an empty profile', async () => {
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (request: Request) => {
      const path = new URL(request.url).pathname;
      if (path === '/api/users') {
        return Response.json({
          users: [
            { id: 'user', username: 'Reader', type: 'user' },
            { id: 'bad', username: 'Another Reader', type: 'user', lastSeen: 10000 },
          ],
        });
      }
      if (path === '/api/users/bad') {
        return new Response(null, { status: 403 });
      }
      return original(request);
    });
    await enable();
    const data = await context.service.data();
    expect(data.servers[0]?.userErrors).toEqual([
      { userId: 'bad', message: 'ABS metrics user details failed (HTTP 403).' },
    ]);
    expect(data.servers[0]?.groups.find((group) => group.name === 'users')?.error).toBe(true);
    expect((await context.service.export(`Bearer ${token}`)).body).toContain(
      'audiobookshelf_user_listening_seconds',
    );
    expect(
      data.servers[0]?.groups
        .flatMap((group) => group.samples)
        .some((sample) => sample.labels?.user_id === 'user'),
    ).toBe(true);
    expect(
      data.servers[0]?.groups
        .flatMap((group) => group.samples)
        .some((sample) => sample.labels?.user_id === 'bad'),
    ).toBe(true);
  });

  it('retains snapshots only in memory and clears them on shutdown', async () => {
    await enable();
    expect(
      (await context.service.data()).servers[0]?.groups.some((group) => group.samples.length),
    ).toBe(true);
    const settings = await context.database.db.selectFrom('app_settings').selectAll().execute();
    const metricSettings = settings.find((setting) => setting.key === 'abs-metrics');
    expect(Object.keys(JSON.parse(metricSettings!.value_json))).toEqual(
      expect.arrayContaining(['enabled', 'scanMode', 'scanIntervalMinutes', 'tokenHash']),
    );
    expect(metricSettings?.value_json).not.toContain('samples');
    expect(metricSettings?.value_json).not.toContain('session');
    await context.service.stop();
    expect(
      (await context.service.data()).servers[0]?.groups.every(
        (group) => group.samples.length === 0,
      ),
    ).toBe(true);
  });

  it('escapes Prometheus labels and emits each family definition once', () => {
    const result = renderMetrics(
      [1, 2].map((value) => ({
        name: 'audiobookshelf_users',
        help: 'Users.',
        value,
        labels: { name: 'A"B\\C\nD' },
      })),
    );
    expect(result).toContain('name="A\\"B\\\\C\\nD"');
    expect(result.match(/# TYPE/g)).toHaveLength(1);
  });
});
