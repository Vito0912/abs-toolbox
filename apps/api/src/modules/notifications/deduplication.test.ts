import { expect, it } from 'vitest';
import type { DomainEvent } from '@abs-toolbox/contracts/domain';
import { notificationIdentities } from './deduplication.js';

const message = { title: 'Notification', body: 'Same rendered text' };
const base = { serverId: 'server', occurredAt: '2026-11-27T10:00:00Z' };
function socket(eventName: string, payload: unknown, socketUserId = 'admin'): DomainEvent {
  return {
    ...base,
    type: 'abs.socket.event',
    eventName,
    payload,
    socketUserId,
    connectionKind: 'admin',
    validation: 'valid',
  };
}
const started: DomainEvent = {
  ...base,
  type: 'abs.user.playback.started',
  userId: 'alice',
  username: 'Alice',
  sessionId: 'session',
  itemId: 'book',
  itemTitle: 'Book',
  duration: 60,
  deviceDescription: null,
};

it('gives every supported notification family a general content deduplication key', () => {
  const events: DomainEvent[] = [
    socket('user_online', { id: 'alice', username: 'Alice' }),
    socket('log', { level: 2, timestamp: 'one', message: 'Message' }),
    socket('future_event', { id: 'resource', nested: { value: 'example' } }),
    socket('user_session_closed', 'session', 'alice'),
    started,
    {
      ...base,
      type: 'abs.user.media.finished',
      userId: 'alice',
      itemId: 'book',
      duration: null,
      sessionId: null,
      deviceDescription: null,
    },
    {
      ...base,
      type: 'abs.library.item.added',
      item: {
        id: 'book',
        libraryId: 'library',
        title: 'Book',
        authors: [],
        narrators: [],
        genres: [],
        tags: [],
        series: [],
        publisher: null,
        language: null,
        publishedYear: null,
        addedAt: null,
      },
    },
    {
      ...base,
      type: 'toolbox.abs.connection.changed',
      userId: 'admin',
      connectionKind: 'admin',
      connected: true,
    },
    {
      ...base,
      type: 'toolbox.smart-list.reconciled',
      smartListId: 'list',
      addedCount: 1,
      removedCount: 0,
      memberCount: 4,
    },
    {
      ...base,
      type: 'toolbox.conversion.failed',
      itemId: 'book',
      itemTitle: 'Book',
      error: 'failed',
    },
    {
      ...base,
      type: 'toolbox.conversion.succeeded',
      itemId: 'book',
      itemTitle: 'Book',
      source: { codec: 'mp3', bitrateKbps: 128, channels: 2 },
      target: { codec: 'opus', bitrateKbps: 56, channels: 1 },
    },
  ];
  for (const event of events) {
    expect(notificationIdentities(event, message)[0]?.windowMs).toBe(30_000);
    expect(notificationIdentities({ ...event, occurredAt: 'later' }, message)).toEqual(
      notificationIdentities(event, message),
    );
    expect(notificationIdentities({ ...event, serverId: 'other' }, message)[0]?.key).not.toBe(
      notificationIdentities(event, message)[0]?.key,
    );
    expect(notificationIdentities(event, { ...message, body: 'Different' })[0]?.key).not.toBe(
      notificationIdentities(event, message)[0]?.key,
    );
  }
});

it('deduplicates changing transport timestamps and property order without conflating subjects', () => {
  expect(
    notificationIdentities(socket('log', { timestamp: 'one', message: 'Hi', level: 2 }), message),
  ).toEqual(
    notificationIdentities(socket('log', { level: 2, message: 'Hi', timestamp: 'two' }), message),
  );
  expect(
    notificationIdentities(
      socket('future', { nested: { userId: 'alice', itemId: 'book' } }),
      message,
    ),
  ).toEqual(
    notificationIdentities(
      socket('future', { nested: { itemId: 'book', userId: 'alice' } }),
      message,
    ),
  );
  for (const event of [
    { ...started, userId: 'bob' },
    { ...started, itemId: 'other-book' },
    { ...started, sessionId: 'other-session' },
  ])
    expect(notificationIdentities(event, message)[0]?.key).not.toBe(
      notificationIdentities(started, message)[0]?.key,
    );
  expect(
    notificationIdentities(socket('user_session_closed', 'other', 'alice'), message)[0]?.key,
  ).not.toBe(
    notificationIdentities(socket('user_session_closed', 'session', 'alice'), message)[0]?.key,
  );
  expect(
    notificationIdentities(socket('user_session_closed', 'session', 'bob'), message)[0]?.key,
  ).not.toBe(
    notificationIdentities(socket('user_session_closed', 'session', 'alice'), message)[0]?.key,
  );
});

it('uses durable per-action keys for playback and session closure, and per-user online cooldowns', () => {
  expect(notificationIdentities(started, message)[1]).toMatchObject({ perAction: true });
  expect(notificationIdentities(started, message)[1]?.windowMs).toBeUndefined();
  expect(
    notificationIdentities(socket('user_session_closed', 'session', 'alice'), message)[1],
  ).toMatchObject({ perAction: true });
  expect(
    notificationIdentities(socket('user_online', { id: 'alice', session: null }), message),
  ).toEqual(
    notificationIdentities(
      socket('user_online', { id: 'alice', session: { id: 'new-session' } }),
      message,
    ),
  );
  expect(notificationIdentities(socket('user_online', { id: 'bob' }), message)[0]?.key).not.toBe(
    notificationIdentities(socket('user_online', { id: 'alice' }), message)[0]?.key,
  );
});
