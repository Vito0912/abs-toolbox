import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AbsRestClient } from '@abs-toolbox/abs/rest';
import { collectMetrics, renderMetrics } from './collector.js';
import type { MetricSample } from './types.js';

const now = Date.parse('2026-11-01T12:00:00Z');
const sessions = [
  {
    id: 's1',
    userId: 'u1',
    libraryId: 'books',
    libraryItemId: 'b1',
    mediaType: 'book',
    displayTitle: 'Book One',
    deviceInfo: { clientName: 'App', deviceName: 'Reader phone', ipAddress: 'private-ip' },
    playMethod: 0,
    startedAt: Date.parse('2026-11-01T08:00:00Z'),
    updatedAt: now,
    timeListening: 100,
    duration: 200,
    currentTime: 100,
  },
  {
    id: 's2',
    userId: 'u1',
    libraryId: 'books',
    libraryItemId: 'b2',
    mediaType: 'book',
    deviceInfo: { clientName: 'Web' },
    playMethod: 1,
    startedAt: Date.parse('2026-10-31T20:00:00Z'),
    updatedAt: now - 1000,
    timeListening: '50',
    duration: 400,
    currentTime: 50,
  },
  {
    id: 's3',
    userId: 'u1',
    libraryId: 'podcasts',
    libraryItemId: 'p1',
    episodeId: 'e1',
    mediaType: 'podcast',
    deviceInfo: { clientName: 'App' },
    playMethod: 0,
    startedAt: Date.parse('2026-10-30T08:00:00Z'),
    updatedAt: now - 2000,
    timeListening: 150,
    duration: 300,
    currentTime: 150,
  },
];
const annual = {
  numListeningSessions: 3,
  numBooksAdded: 5,
  numAuthorsAdded: 4,
  totalBooksAddedSize: 1024,
  totalBooksAddedDuration: 1000,
  totalBooksSize: 4096,
  totalBooksDuration: 3000,
  totalListeningTime: 300,
  numBooks: 10,
  topAuthors: [{ name: 'Writer', time: 150 }],
  topNarrators: [{ name: 'Narrator', time: 150 }],
  topGenres: [{ genre: 'Fantasy', time: 150 }],
};
const fixtures: Record<string, unknown> = {
  '/api/stats/server': {
    books: { totalSize: 4096, numItems: 10, numAudioFiles: 20 },
    podcasts: { totalSize: 1024, numItems: 2, numAudioFiles: 5 },
    total: { totalSize: 5120, numItems: 12, numAudioFiles: 25 },
  },
  '/api/stats/year/2025': annual,
  '/api/stats/year/2026': annual,
  '/api/users': { users: [{ id: 'u1', username: 'Reader', type: 'user' }] },
  '/api/users/u1': {
    id: 'u1',
    username: 'Reader',
    type: 'user',
    token: 'private-token',
    bookmarks: [{}, {}],
    isActive: true,
    isLocked: false,
    lastSeen: now,
    mediaProgress: [
      {
        libraryItemId: 'b1',
        isFinished: false,
        progress: 0.5,
        currentTime: 100,
        duration: 200,
        displayTitle: 'Book One',
        startedAt: now - 1000,
        lastUpdate: now,
      },
      {
        libraryItemId: 'b2',
        isFinished: true,
        progress: 1,
        currentTime: 400,
        duration: 400,
        finishedAt: now - 2000,
      },
      {
        libraryItemId: 'p1',
        episodeId: 'e1',
        isFinished: false,
        progress: 0.25,
        currentTime: 20,
        duration: 80,
      },
      {
        libraryItemId: 'b3',
        isFinished: false,
        progress: 0,
        currentTime: 0,
        duration: 200,
        hideFromContinueListening: true,
      },
    ],
  },
  '/api/users/u1/listening-stats': {
    totalTime: 300,
    today: 50,
    days: {
      '2026-11-01': 50,
      '2026-10-31': 40,
      '2026-10-30': 30,
      '2020-01-01': 10,
      '2026-11-02': 999,
      '2026-02-30': 777,
    },
    dayOfWeek: { Sunday: 50, Saturday: 40, Friday: 30 },
    items: {
      b1: {
        timeListening: 100,
        mediaMetadata: {
          title: 'Book One',
          authors: [{ id: 'a', name: 'Writer' }],
          genres: ['Fantasy'],
          narrators: ['Narrator'],
        },
      },
      b2: {
        timeListening: 50,
        mediaMetadata: {
          title: 'Book Two',
          authors: [
            { id: 'a', name: 'Writer' },
            { id: 'b', name: 'Coauthor' },
          ],
          genres: ['Fantasy'],
          narrators: ['Narrator'],
        },
      },
      p1: {
        timeListening: 150,
        mediaMetadata: { title: 'Podcast', author: 'Host', genres: ['News'] },
      },
    },
  },
  '/api/users/u1/listening-sessions': { total: 3, sessions },
  '/api/users/online': { usersOnline: [{ id: 'u1' }], openSessions: [sessions[0]] },
  '/api/libraries': { libraries: [{ id: 'books', name: 'Books' }] },
  '/api/libraries/books/stats': {
    totalItems: 10,
    totalDuration: 3000,
    totalSize: 4096,
    numAudioTracks: 20,
    longestItems: [{ id: 'b1', title: 'Book One', duration: 500 }],
    largestItems: [
      { id: 'b1', title: 'Book One', size: 1024 },
      { id: 'large-only', title: 'Largest Only', size: 512 },
    ],
    authorsWithCount: [{ id: 'a', name: 'Writer', count: 6 }],
    genresWithCount: [{ genre: 'Fantasy', count: 8 }],
  },
  '/api/libraries/books/filterdata': {
    authors: [{ id: 'a', name: 'Writer' }],
    series: [],
    genres: ['Fantasy'],
    tags: [],
    narrators: ['Narrator'],
    publishers: [],
    languages: [],
    publishedDecades: [],
  },
};
const rest = new AbsRestClient('https://abs.test', 'admin-secret');
let requests: string[];
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  requests = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      const path = new URL(request.url).pathname;
      requests.push(path);
      return path in fixtures ? Response.json(fixtures[path]) : new Response(null, { status: 404 });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
function value(samples: MetricSample[], name: string, labels: Record<string, string> = {}) {
  const found = samples.filter(
    (sample) =>
      sample.name === `audiobookshelf_${name}` &&
      Object.entries(labels).every(([key, value]) => sample.labels?.[key] === value),
  );
  expect(found, `${name} ${JSON.stringify(labels)}`).toHaveLength(1);
  return found[0]!.value;
}

describe('detailed ABS metric collection', () => {
  it('collects complete server groups and current/previous annual statistics', async () => {
    const samples = await collectMetrics(rest, 'server');
    expect(value(samples, 'server_audio_files', { media_type: 'total' })).toBe(25);
    expect(value(samples, 'server_size_bytes', { media_type: 'books' })).toBe(4096);
    expect(value(samples, 'server_year_books_added', { year: '2026' })).toBe(5);
    expect(value(samples, 'server_year_listening_seconds', { year: '2025' })).toBe(300);
    expect(
      value(samples, 'server_year_author_listening_seconds', {
        year: '2026',
        author_name: 'Writer',
      }),
    ).toBe(150);
    expect(
      value(samples, 'server_year_genre_listening_seconds', { year: '2026', genre: 'Fantasy' }),
    ).toBe(150);
  });

  it('exports library rankings, averages and author/genre inventory counts', async () => {
    const samples = await collectMetrics(rest, 'libraries');
    expect(value(samples, 'library_average_item_duration_seconds')).toBe(300);
    expect(value(samples, 'library_maximum_item_size_bytes')).toBe(1024);
    expect(value(samples, 'library_longest_item_duration_seconds', { item_id: 'b1' })).toBe(500);
    expect(value(samples, 'library_author_items', { author_id: 'a' })).toBe(6);
    expect(value(samples, 'library_genre_items', { genre: 'Fantasy' })).toBe(8);
    expect(
      value(samples, 'library_ranked_item_info', { item_id: 'large-only', title: 'Largest Only' }),
    ).toBe(1);
    expect(
      samples.filter(
        (sample) =>
          sample.name === 'audiobookshelf_library_ranked_item_info' &&
          sample.labels?.item_id === 'b1',
      ),
    ).toHaveLength(1);
  });

  it('fetches actual user progress and exports calendar, streak and per-item details', async () => {
    const samples = (
      await Promise.all([collectMetrics(rest, 'profiles'), collectMetrics(rest, 'users')])
    ).flat();
    expect(requests).toContain('/api/users/u1');
    expect(value(samples, 'user_finished_books')).toBe(1);
    expect(value(samples, 'user_in_progress_items')).toBe(2);
    expect(value(samples, 'user_not_started_items')).toBe(1);
    expect(value(samples, 'user_in_progress_remaining_seconds')).toBe(160);
    expect(value(samples, 'user_bookmarks')).toBe(2);
    expect(value(samples, 'user_item_progress_ratio', { item_id: 'b1' })).toBe(0.5);
    expect(value(samples, 'user_item_remaining_seconds', { item_id: 'p1', episode_id: 'e1' })).toBe(
      60,
    );
    expect(value(samples, 'user_year_finished_items', { year: '2026', media_type: 'book' })).toBe(
      1,
    );
    expect(value(samples, 'user_daily_listening_seconds', { date: '2026-11-01' })).toBe(50);
    expect(value(samples, 'user_window_listening_seconds', { window: '7d' })).toBe(120);
    expect(value(samples, 'user_monthly_listening_seconds', { month: '2026-10' })).toBe(70);
    expect(value(samples, 'user_current_streak_days')).toBe(3);
    expect(value(samples, 'user_longest_streak_days')).toBe(3);
    expect(value(samples, 'user_active_days')).toBe(4);
    expect(
      samples.some((sample) =>
        ['2020-01-01', '2026-11-02', '2026-02-30'].includes(sample.labels?.date ?? ''),
      ),
    ).toBe(false);
    expect(value(samples, 'user_author_listening_seconds', { author_id: 'a' })).toBe(150);
    expect(value(samples, 'user_author_listening_seconds', { author_name: 'Host' })).toBe(150);
    expect(value(samples, 'user_genre_listening_seconds', { genre: 'Fantasy' })).toBe(150);
    const output = renderMetrics(samples);
    expect(output).not.toContain('private-token');
    expect(output).not.toContain('admin-secret');
    expect(output).not.toContain('private-ip');
  });

  it('exports per-user client, library, media, hour and session distribution metrics without cross products', async () => {
    const samples = (
      await Promise.all([collectMetrics(rest, 'profiles'), collectMetrics(rest, 'users')])
    ).flat();
    expect(value(samples, 'user_client_listening_seconds', { client: 'App' })).toBe(250);
    expect(value(samples, 'user_library_listening_seconds', { library_id: 'books' })).toBe(150);
    expect(value(samples, 'user_media_type_listening_seconds', { media_type: 'podcast' })).toBe(
      150,
    );
    expect(value(samples, 'user_hour_sessions', { hour: '08' })).toBe(2);
    expect(value(samples, 'user_session_listening_quantile_seconds', { quantile: '0.5' })).toBe(
      100,
    );
    expect(value(samples, 'user_session_average_listening_seconds')).toBe(100);
    expect(value(samples, 'user_last_session_info', { client: 'App', title: 'Book One' })).toBe(1);
    expect(
      samples
        .filter((sample) => sample.name === 'audiobookshelf_user_client_listening_seconds')
        .every((sample) => !sample.labels?.item_id && !sample.labels?.year),
    ).toBe(true);
    const keys = samples.map(
      (sample) => `${sample.name}/${JSON.stringify(Object.entries(sample.labels ?? {}).sort())}`,
    );
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('counts unique open session IDs and includes anonymous sessions without inventing a user', async () => {
    const original = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (request: Request) => {
        if (new URL(request.url).pathname === '/api/users/online') {
          return Response.json({
            usersOnline: [{ id: 'u1' }],
            openSessions: [
              sessions[0],
              sessions[0],
              { id: 'shared', userId: null, currentTime: 0, duration: null, timeListening: null },
            ],
          });
        }
        return original(request);
      }),
    );
    const samples = await collectMetrics(rest, 'activity');
    expect(value(samples, 'active_sessions')).toBe(2);
    expect(value(samples, 'user_active_sessions', { user_id: 'u1' })).toBe(1);
    expect(
      value(samples, 'session_info', { session_id: 'shared', username: 'Anonymous listener' }),
    ).toBe(1);
    expect(
      samples.find((sample) => sample.labels?.session_id === 'shared')?.labels?.user_id,
    ).toBeUndefined();
  });

  it('exposes now-playing metadata, progress and remaining time for open sessions', async () => {
    const samples = await collectMetrics(rest, 'activity');
    expect(value(samples, 'session_info', { session_id: 's1', item_id: 'b1', client: 'App' })).toBe(
      1,
    );
    expect(value(samples, 'session_progress_ratio', { session_id: 's1' })).toBe(0.5);
    expect(value(samples, 'session_remaining_seconds', { session_id: 's1' })).toBe(100);
  });
});
