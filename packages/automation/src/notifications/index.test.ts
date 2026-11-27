import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ntfyProvider,
  validateNotificationTemplate,
  validateNotificationCondition,
  previewNotification,
} from './index.js';

afterEach(() => vi.unstubAllGlobals());

describe('ntfy delivery', () => {
  it('encodes an emoji title in the HTTP header', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', fetch);

    await ntfyProvider.send({ baseUrl: 'https://ntfy.example', topic: 'books' }, null, {
      title: '📚 Book finished',
      body: 'Dune',
    });

    const request = fetch.mock.calls[0];
    expect(request).toBeDefined();
    expect(request?.[1]?.redirect).toBe('error');
    expect((request?.[1]?.headers as Record<string, string>).Title).toMatch(/^=\?UTF-8\?B\?.+\?=$/);
  });
});

describe('notification template validation', () => {
  it('accepts stable context fields and rejects unknown variables', async () => {
    await expect(
      validateNotificationTemplate(
        '{{ user.username }} finished a book',
        '{{ media.title }} in {{ media.library.name }}',
        'abs.user.media.finished',
      ),
    ).resolves.toBeUndefined();

    await expect(
      validateNotificationTemplate(
        '{{ user.unknownField }}',
        '{{ media.title }}',
        'abs.user.media.finished',
      ),
    ).rejects.toThrow();
  });
});

it('restricts template references to the selected event, including conditional references', async () => {
  await expect(
    validateNotificationTemplate(
      '{{ server.name }}',
      '{% if user.username %}Hi{% endif %}',
      'toolbox.conversion.failed',
    ),
  ).rejects.toThrow('not available');
  await expect(
    validateNotificationTemplate(
      'Connected',
      '{{ event.connected }}',
      'toolbox.abs.connection.changed',
    ),
  ).resolves.toBeUndefined();
  await expect(
    validateNotificationTemplate('Finished', '{{ event.connected }}', 'abs.user.media.finished'),
  ).rejects.toThrow('not available');
  await expect(
    validateNotificationTemplate(
      '{% assign who = user.username %}{{ who }}',
      '{{ media.title }}',
      'abs.user.media.finished',
    ),
  ).resolves.toBeUndefined();
});
it('permits only event-supported filters and an empty AND group for all events', () => {
  const library = {
    type: 'predicate',
    predicate: { field: 'libraryId', operator: 'is', value: 'library' },
  };
  const user = { type: 'predicate', predicate: { field: 'userId', operator: 'is', value: 'user' } };
  expect(() => validateNotificationCondition(library, 'toolbox.abs.connection.changed')).toThrow(
    'not a filter',
  );
  expect(() => validateNotificationCondition(user, 'abs.library.item.added')).toThrow(
    'not a filter',
  );
  expect(() => validateNotificationCondition(user, 'abs.user.media.finished')).not.toThrow();
  expect(() =>
    validateNotificationCondition(
      { type: 'group', operator: 'and', children: [] },
      'toolbox.conversion.failed',
    ),
  ).not.toThrow();
  expect(() =>
    validateNotificationCondition(
      { type: 'predicate', predicate: { field: 'serverId', operator: 'is', value: 'server' } },
      'abs.user.media.finished',
    ),
  ).toThrow('not a filter');
});
it('previews only the chosen event context even when the caller provides other fields', async () => {
  await expect(
    previewNotification(
      '{{ server.name }}',
      '{{ event.connected }}',
      'toolbox.abs.connection.changed',
      { server: { name: 'Home' }, event: { connected: false }, media: { title: 'Book' } },
    ),
  ).resolves.toEqual({ title: 'Home', body: 'false' });
  await expect(
    previewNotification('Conversion', '{{ user.username }}', 'toolbox.conversion.failed', {
      user: { username: 'Alice' },
    }),
  ).rejects.toThrow('not available');
});

it('matches log messages with text operators and respects missing fields and case', async () => {
  const { notificationMatches } = await import('./index.js');
  const condition = (operator: string, value: string, caseSensitive = false) =>
    validateNotificationCondition(
      {
        type: 'predicate',
        predicate: { field: 'payload.message', operator, value, caseSensitive },
      },
      'abs.socket.log',
    );
  expect(
    notificationMatches(condition('contains', 'scan'), {
      'payload.message': 'Library SCAN completed',
    }),
  ).toBe(true);
  expect(
    notificationMatches(condition('contains', 'scan', true), {
      'payload.message': 'Library SCAN completed',
    }),
  ).toBe(false);
  expect(
    notificationMatches(condition('is', 'scan'), { 'payload.message': 'scan completed' }),
  ).toBe(false);
  expect(notificationMatches(condition('is', 'scan'), { 'payload.message': 'SCAN' })).toBe(true);
  expect(notificationMatches(condition('is-not', 'scan'), {})).toBe(false);
  expect(() =>
    validateNotificationCondition(
      {
        type: 'predicate',
        predicate: { field: 'payload.level', operator: 'contains', value: '2' },
      },
      'abs.socket.log',
    ),
  ).toThrow('supports equals');
  await expect(
    validateNotificationTemplate(
      '{{ payload.levelName }}',
      '{{ payload.message }}',
      'abs.socket.log',
    ),
  ).resolves.toBeUndefined();
  await expect(
    validateNotificationTemplate('Log', '{{ user.username }}', 'abs.socket.log'),
  ).rejects.toThrow('not available');
});

it('rejects empty and invalid typed filter values before a notification is saved', () => {
  for (const [field, value] of [
    ['payload.message', '   '],
    ['payload.level', 'not-a-number'],
  ]) {
    expect(() =>
      validateNotificationCondition(
        { type: 'predicate', predicate: { field, operator: 'is', value } },
        'abs.socket.log',
      ),
    ).toThrow();
  }
  expect(() =>
    validateNotificationCondition(
      { type: 'predicate', predicate: { field: 'payload.queued', operator: 'is', value: 'maybe' } },
      'abs.socket.metadata_embed_queue_update',
    ),
  ).toThrow('true or false');
});

it('renders ABS array payloads in loops and nested JSON values without losing fields', async () => {
  await expect(
    previewNotification(
      'Added',
      '{% for book in payload %}{{ book.media.metadata.title }}{% endfor %}',
      'abs.socket.items_added',
      { payload: [{ id: 'book', libraryId: 'books', media: { metadata: { title: 'Dune' } } }] },
    ),
  ).resolves.toEqual({ title: 'Added', body: 'Dune' });
  await expect(
    previewNotification(
      'Authors',
      '{% for author in payload.media.metadata.authors %}{{ author.name }}{% endfor %}',
      'abs.socket.item_added',
      {
        payload: {
          id: 'book',
          libraryId: 'books',
          media: { metadata: { authors: [{ id: 'author', name: 'Frank Herbert' }] } },
        },
      },
    ),
  ).resolves.toEqual({ title: 'Authors', body: 'Frank Herbert' });
});

it('allows version-specific raw JSON fields while restricting the surrounding context', async () => {
  await expect(
    previewNotification('Added', '{{ payload.media.extra.title }}', 'abs.socket.item_added', {
      payload: {
        id: 'book',
        libraryId: 'library',
        media: { extra: { title: 'Version-specific title' } },
      },
    }),
  ).resolves.toEqual({ title: 'Added', body: 'Version-specific title' });
  await expect(
    validateNotificationTemplate('Title', '{{ user.username }}', 'abs.socket.item_added'),
  ).rejects.toThrow('not available');
});
