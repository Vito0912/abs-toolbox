import { expect, it } from 'vitest';
import { absEventRegistry } from '../abs-ws/index.js';
import { notificationEvent, notificationContext } from './index.js';

it('covers every registered socket event and provides raw JSON for every payload', () => {
  for (const name of Object.keys(absEventRegistry)) {
    const definition = notificationEvent(`abs.socket.${name}`)!;
    expect(definition.variables.some((variable) => variable.path === 'payloadJson')).toBe(true);
    expect(definition.filters).toContain('payloadJson');
  }
});
it('offers log message comparisons without unrelated Library or User fields', () => {
  const log = notificationEvent('abs.socket.log')!;
  expect(log.filters[0]).toBe('payload.message');
  expect(log.filters).not.toContain('libraryId');
  expect(log.filters).not.toContain('userId');
  expect(notificationEvent('abs.socket.user_future_event')!.filters).not.toContain('userId');
  expect(
    notificationContext('abs.socket.log', {
      payload: { message: 'Hello', token: 'secret' },
      user: { id: 'alice' },
    }),
  ).toMatchObject({ payload: { message: 'Hello' } });
});
it('exposes collection and playlist names and their supported scope fields', () => {
  expect(notificationEvent('abs.socket.collection_added')!.filters).toContain('payload.name');
  expect(notificationEvent('abs.socket.collection_added')!.filters).not.toContain('userId');
  expect(notificationEvent('abs.socket.playlist_added')!.filters).toEqual(
    expect.arrayContaining(['libraryId', 'userId', 'payload.name']),
  );
});

it('keeps complete payload objects, arrays, scalars and empty events', async () => {
  const { notificationSampleContext } = await import('./index.js');
  for (const [name, payload] of [
    [
      'item_added',
      {
        id: 'book',
        libraryId: 'books',
        media: { metadata: { title: 'Dune' }, tags: ['Sci-fi'], futureField: { value: 42 } },
      },
    ],
    ['items_added', [{ id: 'book', libraryId: 'books' }]],
    ['admin_message', 'Hello'],
    ['stream_closed', 'stream-id'],
    ['pong', null],
  ] as const) {
    const context = notificationContext(`abs.socket.${name}`, { payload });
    expect(context.payload).toEqual(payload);
    expect(JSON.parse(String(context.payloadJson))).toEqual(payload);
  }
  expect(Array.isArray(notificationSampleContext('abs.socket.items_added').payload)).toBe(true);
});

it('lists verified metadata, session, download and task fields', () => {
  for (const [name, paths] of [
    [
      'item_added',
      [
        'payload.media.metadata.title',
        'payload.media.metadata.authors',
        'payload.media.chapters',
        'payload.media.audioFiles',
      ],
    ],
    [
      'user_stream_update',
      [
        'payload.session.libraryId',
        'payload.session.deviceInfo.osName',
        'payload.session.audioTracks',
      ],
    ],
    [
      'task_finished',
      ['payload.action', 'payload.isFailed', 'payload.errorKey', 'payload.data.encodeOptions'],
    ],
    [
      'episode_download_finished',
      ['payload.failed', 'payload.podcastTitle', 'payload.publishedAt'],
    ],
    ['cover_search_result', ['payload.provider', 'payload.covers', 'payload.total']],
  ] as const) {
    const variables = notificationEvent(`abs.socket.${name}`)!.variables.map(
      (variable) => variable.path,
    );
    expect(variables).toEqual(expect.arrayContaining([...paths]));
  }
});

it('offers only scopes that identify a subject and keeps old event choices out of new rules', async () => {
  const { notificationEventDefinitions } = await import('./index.js');
  for (const name of [
    'scan_start',
    'scan_complete',
    'items_added',
    'episode_download_queue_cleared',
  ]) {
    expect(notificationEvent(`abs.socket.${name}`)!.filters).not.toContain('libraryId');
  }
  for (const name of [
    'library_added',
    'author_updated',
    'episode_download_finished',
    'user_stream_update',
  ]) {
    expect(notificationEvent(`abs.socket.${name}`)!.filters).toContain('libraryId');
  }
  expect(notificationEvent('abs.socket.user_session_closed')!.filters).toContain('userId');
  expect(
    notificationEventDefinitions.some((event) => event.eventType === 'abs.library.item.added'),
  ).toBe(false);
  expect(notificationEvent('abs.library.item.added')).toBeDefined();
  expect(
    notificationEventDefinitions.some((event) => event.eventType === 'abs.socket.scan_start'),
  ).toBe(false);
});

it('provides unique variables and schema-valid JSON examples for every advertised ABS event', async () => {
  const { notificationEventDefinitions, notificationSampleContext } = await import('./index.js');
  for (const [name, registered] of Object.entries(absEventRegistry)) {
    const definition = notificationEventDefinitions.find(
      (event) => event.eventType === `abs.socket.${name}`,
    );
    if (!definition) continue;
    const paths = definition.variables.map((variable) => variable.path);
    expect(new Set(paths).size, name).toBe(paths.length);
    const payload = notificationSampleContext(definition.eventType).payload;
    expect(registered.schema.safeParse(payload).success, name).toBe(true);
  }
});
