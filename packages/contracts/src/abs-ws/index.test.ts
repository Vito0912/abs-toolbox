import { describe, expect, it } from 'vitest';
import { routeAbsPacket } from './index.js';

describe('canonical ABS routing', () => {
  const item = { id: 'book', libraryId: 'library' };
  it('accepts one admin broadcast and drops copies on user sockets', () => {
    expect(
      routeAbsPacket('server', { kind: 'admin', userId: 'admin' }, 'item_added', item)?.validation,
    ).toBe('valid');
    expect(
      routeAbsPacket('server', { kind: 'user', userId: 'alice' }, 'item_added', item),
    ).toBeNull();
    expect(
      routeAbsPacket('server', { kind: 'user', userId: 'bob' }, 'item_added', item),
    ).toBeNull();
  });
  it('keeps private progress scoped to its user socket', () => {
    expect(
      routeAbsPacket('server', { kind: 'user', userId: 'alice' }, 'user_item_progress_updated', {
        data: { libraryItemId: 'book', userId: 'alice', progress: 0.5, isFinished: false },
      })?.validation,
    ).toBe('valid');
    expect(
      routeAbsPacket('server', { kind: 'user', userId: 'alice' }, 'user_item_progress_updated', {
        data: { libraryItemId: 'book', userId: 'bob', progress: 0.5, isFinished: false },
      })?.validation,
    ).toBe('invalid');
  });
  it('accepts the main token owner’s progress on the primary socket without trusting another user’s progress', () => {
    for (const kind of ['admin', 'user'] as const) {
      expect(
        routeAbsPacket('server', { kind, userId: 'alice' }, 'user_item_progress_updated', {
          data: { libraryItemId: 'book', userId: 'alice', progress: 0.5, isFinished: false },
        })?.validation,
      ).toBe('valid');
      expect(
        routeAbsPacket('server', { kind, userId: 'alice' }, 'user_item_progress_updated', {
          data: { libraryItemId: 'book', userId: 'bob', progress: 0.5, isFinished: false },
        })?.validation,
      ).toBe('invalid');
    }
  });
  it('rejects malformed progress timestamps before normalization', () => {
    const packet = routeAbsPacket(
      'server',
      { kind: 'user', userId: 'alice' },
      'user_item_progress_updated',
      {
        data: {
          libraryItemId: 'book',
          userId: 'alice',
          progress: 1,
          isFinished: true,
          lastUpdate: Number.MAX_VALUE,
        },
      },
    );

    expect(packet?.validation).toBe('invalid');
  });
  it('surfaces unknown packets', () => {
    expect(
      routeAbsPacket('server', { kind: 'admin', userId: 'admin' }, 'new_event', {})?.validation,
    ).toBe('unknown');
  });
  it('accepts user catalog changes only from the admin socket', () => {
    expect(
      routeAbsPacket('server', { kind: 'admin', userId: 'admin' }, 'user_added', { id: 'alice' })
        ?.validation,
    ).toBe('valid');
    expect(
      routeAbsPacket('server', { kind: 'user', userId: 'alice' }, 'user_added', { id: 'alice' }),
    ).toBeNull();
  });
  it('routes public user stream changes through the admin socket', () => {
    const packet = {
      id: 'alice',
      session: {
        id: 'session-one',
        libraryItemId: 'book',
        displayTitle: 'Dune',
        deviceInfo: { deviceName: 'Phone' },
      },
    };

    expect(
      routeAbsPacket('server', { kind: 'admin', userId: 'admin' }, 'user_stream_update', packet)
        ?.validation,
    ).toBe('valid');
    expect(
      routeAbsPacket('server', { kind: 'user', userId: 'alice' }, 'user_stream_update', packet),
    ).toBeNull();
  });
});

describe('known ABS event families', () => {
  it.each([
    ['collection_added', { id: 'collection' }],
    ['user_online', { id: 'alice', username: 'Alice', session: null }],
    ['user_offline', { id: 'alice', session: null }],
    ['items_added', [{ id: 'book', libraryId: 'library' }]],
    ['items_updated', [{ id: 'book', libraryId: 'library' }]],
    ['library_added', { id: 'library', name: 'Books' }],
    ['scan_complete', { id: 'library', type: 'scan', name: 'Books', results: null }],
    ['author_added', { id: 'author', name: 'Ursula Le Guin' }],
    ['series_removed', { id: 'series' }],
    [
      'authors_num_books_updated',
      { libraryId: 'library', authors: [{ id: 'author', numBooks: 2 }] },
    ],
    ['task_progress', { libraryItemId: 'book', progress: 52 }],
    ['track_progress', { libraryItemId: 'book', ino: '123', progress: 20 }],
    ['metadata_embed_queue_update', { libraryItemId: 'book', queued: true }],
    ['episode_download_started', { id: 'download', libraryItemId: 'podcast' }],
    ['episode_download_queue_cleared', 'podcast'],
    ['rss_feed_open', { id: 'feed' }],
    ['share_closed', { id: 'share' }],
    ['backup_applied', undefined],
    ['notifications_updated', { enabled: true }],
    ['admin_message', 'Hello'],
    ['init', { userId: 'vito', username: 'vito' }],
    ['auth_failed', { message: 'Invalid token' }],
  ])('recognizes %s from the server', (name, payload) => {
    expect(
      routeAbsPacket('server', { kind: 'admin', userId: 'vito' }, name as string, payload)
        ?.validation,
    ).toBe('valid');
  });
  it('accepts private user updates and checks their identity', () => {
    expect(
      routeAbsPacket('server', { kind: 'user', userId: 'alice' }, 'user_updated', { id: 'alice' })
        ?.validation,
    ).toBe('valid');
    expect(
      routeAbsPacket('server', { kind: 'user', userId: 'alice' }, 'user_updated', { id: 'bob' })
        ?.validation,
    ).toBe('invalid');
    expect(
      routeAbsPacket('server', { kind: 'admin', userId: 'vito' }, 'user_updated', { id: 'bob' })
        ?.validation,
    ).toBe('valid');
  });
  it('accepts private stream packets on their originating socket', () => {
    expect(
      routeAbsPacket('server', { kind: 'admin', userId: 'vito' }, 'stream_progress', {
        stream: 'stream',
        chunks: [],
        numSegments: 0,
        percent: '0%',
      })?.validation,
    ).toBe('valid');
    expect(
      routeAbsPacket('server', { kind: 'user', userId: 'alice' }, 'stream_progress', {
        stream: 'stream',
        chunks: [],
        numSegments: 0,
        percent: '0%',
      })?.validation,
    ).toBe('valid');
  });
});

it.each(['__proto__', 'constructor', 'toString'])(
  'treats %s as an unknown event without crashing',
  (eventName) => {
    expect(
      routeAbsPacket('server', { kind: 'admin', userId: 'vito' }, eventName, {})?.validation,
    ).toBe('unknown');
  },
);

it('routes broadcast backup and stream reset events once through the admin socket', () => {
  for (const [name, payload] of [
    ['backup_applied', undefined],
    ['stream_reset', { streamId: 'stream', startTime: 0 }],
  ] as const) {
    expect(
      routeAbsPacket('server', { kind: 'admin', userId: 'admin' }, name, payload)?.validation,
    ).toBe('valid');
    expect(routeAbsPacket('server', { kind: 'user', userId: 'alice' }, name, payload)).toBeNull();
  }
});
