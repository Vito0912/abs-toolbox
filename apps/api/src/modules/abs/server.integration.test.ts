import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { Server as SocketIoServer } from 'socket.io';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../app.js';
import { readConfig } from '../../config/index.js';

const cleanup: Array<() => Promise<void>> = [];

function book(id: string, narrator: string) {
  return {
    id,
    libraryId: 'library',
    mediaType: 'book',
    media: {
      audioFiles: [{ codec: 'mp3', bitRate: 128_000, channels: 2 }],
      metadata: {
        title: id,
        authors: [{ id: 'author-x', name: 'Author X' }],
        narrators: [narrator],
      },
      tags: [],
    },
  };
}

afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) {
    await close();
  }
});

async function fakeAbsServer() {
  const app = Fastify({ logger: false });
  const io = new SocketIoServer(app.server, { transports: ['websocket'] });
  const revokedKeys: string[] = [];
  const inventoryRequests: string[] = [];
  const books = new Map<string, ReturnType<typeof book>>();
  const collectionMembers = new Set<string>();
  let collectionExists = false;
  const encodeRequests: string[] = [];
  const metadataRequests: string[] = [];
  const ntfyMessages: string[] = [];
  const logListenerLevels: number[] = [];
  const openSessions = new Map<string, string>();
  const tokens = new Map([
    ['admin-token', { id: 'admin', username: 'Admin', type: 'admin' }],
    ['admin-token-next', { id: 'admin', username: 'Admin', type: 'admin' }],
    ['alice-token', { id: 'alice', username: 'Alice', type: 'user' }],
  ]);

  app.get('/api/me', async (request, reply) => {
    const user = tokens.get(request.headers.authorization?.replace(/^Bearer /, '') ?? '');
    return user ?? reply.code(401).send({ error: 'Invalid token' });
  });
  app.get('/api/libraries', async () => ({
    libraries: [{ id: 'library', name: 'Audiobooks' }],
  }));
  app.get('/api/users', async () => ({
    users: [
      { id: 'admin', username: 'Admin', type: 'admin' },
      { id: 'alice', username: 'Alice', type: 'user' },
    ],
  }));
  app.get('/api/me/progress', async () => ({ mediaProgress: [] }));
  app.get('/api/tasks', async () => ({ tasks: [] }));
  app.get('/api/sessions/open', async () => ({
    sessions: [...openSessions].map(([userId, id]) => ({ userId, id })),
    shareSessions: [],
  }));
  app.post('/books', async (request) => {
    ntfyMessages.push(String(request.body));
    return 'ok';
  });
  app.get('/api/libraries/:id/filterdata', async () => ({
    authors: [{ id: 'author-x', name: 'Author X' }],
    series: [],
    genres: [],
    tags: [],
    narrators: ['Narrator Y', 'Narrator Z'],
    publishers: [],
    languages: [],
    publishedDecades: [],
  }));
  app.get('/api/libraries/:id/items', async (request) => {
    inventoryRequests.push(request.url);
    const query = z.object({ filter: z.string().optional() }).parse(request.query);
    const [group, encoded] = query.filter?.split('.') ?? [];
    const value = encoded ? Buffer.from(encoded, 'base64').toString() : null;
    const results = [...books.values()].filter((item) => {
      if (!group) {
        return true;
      }
      if (group === 'authors') {
        return value === 'author-x';
      }
      return group === 'narrators' && item.media.metadata.narrators.includes(value ?? '');
    });
    return { results, total: results.length };
  });
  app.get('/api/items/:id', async (request, reply) => {
    const params = z.object({ id: z.string() }).parse(request.params);
    return books.get(params.id) ?? reply.code(404).send({ error: 'Book not found' });
  });
  app.post('/api/tools/item/:id/encode-m4b', async (request) => {
    const params = z.object({ id: z.string() }).parse(request.params);
    const query = z
      .object({ codec: z.string(), bitrate: z.string(), channels: z.string() })
      .parse(request.query);
    encodeRequests.push(params.id);
    const item = books.get(params.id);
    if (item) {
      item.media.audioFiles = [
        {
          codec: query.codec,
          bitRate: Number(query.bitrate.replace(/k$/, '')) * 1000,
          channels: Number(query.channels),
        },
      ];
    }
    setTimeout(() => {
      io.emit('task_finished', {
        id: `encode-${params.id}`,
        action: 'encode-m4b',
        data: { libraryItemId: params.id },
        isFinished: true,
        isFailed: false,
      });
    }, 25);
    return 'Encoding started';
  });
  app.post('/api/tools/item/:id/embed-metadata', async (request) => {
    const params = z.object({ id: z.string() }).parse(request.params);
    metadataRequests.push(params.id);
    setTimeout(() => {
      io.emit('task_finished', {
        id: `embed-${params.id}`,
        action: 'embed-metadata',
        data: { libraryItemId: params.id },
        isFinished: true,
        isFailed: false,
      });
    }, 25);
    return { success: true };
  });
  app.post('/api/collections', async (request) => {
    const body = z.object({ books: z.array(z.string()) }).parse(request.body);
    collectionExists = true;
    for (const id of body.books) {
      collectionMembers.add(id);
    }
    return { id: 'collection-1', books: [...collectionMembers].map((id) => ({ id })) };
  });
  app.get('/api/collections/:id', async (_request, reply) => {
    if (!collectionExists) {
      return reply.code(404).send({ error: 'Collection not found' });
    }

    return {
      id: 'collection-1',
      books: [...collectionMembers].map((id) => ({ id })),
    };
  });
  app.patch('/api/collections/:id', async () => ({
    id: 'collection-1',
    books: [...collectionMembers].map((id) => ({ id })),
  }));
  app.post('/api/collections/:id/batch/add', async (request) => {
    const body = z.object({ books: z.array(z.string()) }).parse(request.body);
    for (const id of body.books) {
      collectionMembers.add(id);
    }
    return { id: 'collection-1', books: [...collectionMembers].map((id) => ({ id })) };
  });
  app.post('/api/collections/:id/batch/remove', async (request) => {
    const body = z.object({ books: z.array(z.string()) }).parse(request.body);
    for (const id of body.books) {
      collectionMembers.delete(id);
    }
    return { id: 'collection-1', books: [...collectionMembers].map((id) => ({ id })) };
  });
  app.post('/api/api-keys', async (request) => {
    const body = z.object({ userId: z.string() }).parse(request.body);
    expect(body.userId).toBe('alice');
    return { apiKey: { id: 'managed-alice', apiKey: 'alice-token' } };
  });
  app.delete('/api/api-keys/:id', async (request) => {
    const params = z.object({ id: z.string() }).parse(request.params);
    revokedKeys.push(params.id);
    return { success: true };
  });

  io.on('connection', (socket) => {
    socket.on('set_log_listener', (level: number) => logListenerLevels.push(level));
    socket.on('auth', (token: string) => {
      const user = tokens.get(token);
      if (user) {
        socket.join(user.id);
        socket.emit('init', { userId: user.id, username: user.username });
      } else {
        socket.emit('auth_failed', { message: 'Invalid token' });
      }
    });
  });

  const url = await app.listen({ host: '127.0.0.1', port: 0 });
  cleanup.push(async () => {
    await new Promise<void>((resolve, reject) =>
      io.close((error) => (error ? reject(error) : resolve())),
    );
    await app.close();
  });

  return {
    io,
    url,
    revokedKeys,
    inventoryRequests,
    books,
    collectionMembers,
    encodeRequests,
    metadataRequests,
    ntfyMessages,
    logListenerLevels,
    openSessions,
    removeCollection() {
      collectionExists = false;
      collectionMembers.clear();
      io.emit('collection_removed', { id: 'collection-1' });
    },
  };
}

async function connectedToolbox(absUrl: string, keyByte: number) {
  const directory = await mkdtemp(join(tmpdir(), 'abs-toolbox-integration-'));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  const toolbox = await createApp({
    DATA_DIR: directory,
    HOST: '127.0.0.1',
    PORT: 3000,
    AUTH_MODE: 'disabled',
    PUBLIC_URL: 'http://localhost:3000',
    OIDC_SCOPES: 'openid profile email',
    APP_MASTER_KEY: Buffer.alloc(32, keyByte).toString('base64'),
    METRICS_ENABLED: true,
    LOG_LEVEL: 'fatal',
  });
  cleanup.push(() => toolbox.fastify.close());

  const created = await toolbox.fastify.inject({
    method: 'POST',
    url: '/api/servers',
    payload: { name: 'Home ABS', url: absUrl, adminApiToken: 'admin-token' },
  });
  expect(created.statusCode).toBe(201);
  const serverId = z.object({ id: z.string() }).parse(created.json()).id;

  await vi.waitFor(async () => {
    const status = await toolbox.fastify.inject('/api/system/status');
    expect(status.json().servers[0].adminSocketConnected).toBe(true);
  });

  return { toolbox, serverId };
}

describe('ABS server management integration', () => {
  it('connects a YAML-managed server, discovers its admin identity and starts selected user capture', async () => {
    const abs = await fakeAbsServer();
    const directory = await mkdtemp(join(tmpdir(), 'abs-toolbox-declarative-'));
    cleanup.push(() => rm(directory, { recursive: true, force: true }));
    const filename = join(directory, 'toolbox.yaml');
    await writeFile(
      filename,
      JSON.stringify({
        version: 1,
        servers: [
          {
            id: 'main',
            name: 'Managed ABS',
            url: abs.url,
            adminApiToken: 'admin-token',
            capture: { mode: 'selected', selectedUserIds: ['alice'] },
          },
        ],
      }),
    );
    let toolbox = await createApp(
      readConfig({
        DATA_DIR: directory,
        CONFIG_FILE: filename,
        APP_MASTER_KEY: Buffer.alloc(32, 25).toString('base64'),
        LOG_LEVEL: 'fatal',
      }),
    );
    cleanup.push(() => toolbox.fastify.close());
    await vi.waitFor(async () => {
      const status = await toolbox.fastify.inject('/api/system/status');
      expect(status.json().servers[0].adminSocketConnected).toBe(true);
      expect(status.json().servers[0].userSocketsConnected).toBe(1);
    });
    expect(
      toolbox.database.sqlite
        .prepare('SELECT admin_abs_user_id FROM abs_servers WHERE id = ?')
        .get('main'),
    ).toEqual({ admin_abs_user_id: 'admin' });
    expect(
      (
        await toolbox.fastify.inject({
          method: 'PUT',
          url: '/api/servers/main',
          payload: { name: 'Changed', url: abs.url },
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await toolbox.fastify.inject({
          method: 'PUT',
          url: '/api/servers/main/user-capture',
          payload: { mode: 'disabled', selectedUserIds: [] },
        })
      ).statusCode,
    ).toBe(409);

    await toolbox.fastify.close();
    await writeFile(
      filename,
      JSON.stringify({
        version: 1,
        servers: [
          {
            id: 'main',
            name: 'Managed ABS',
            url: abs.url,
            adminApiToken: 'admin-token',
            capture: { mode: 'disabled', selectedUserIds: [], revokeManagedTokens: true },
          },
        ],
      }),
    );
    toolbox = await createApp(
      readConfig({
        DATA_DIR: directory,
        CONFIG_FILE: filename,
        APP_MASTER_KEY: Buffer.alloc(32, 25).toString('base64'),
        LOG_LEVEL: 'fatal',
      }),
    );
    await vi.waitFor(() => expect(abs.revokedKeys).toContain('managed-alice'));
  });

  it.each(['all', 'selected'] as const)(
    'reuses the primary connection for its owner in %s capture mode',
    async (mode) => {
      const abs = await fakeAbsServer();
      const { toolbox, serverId } = await connectedToolbox(abs.url, 26);
      const response = await toolbox.fastify.inject({
        method: 'PUT',
        url: `/api/servers/${serverId}/user-capture`,
        payload: { mode, selectedUserIds: ['admin', 'alice'], revokeManagedTokens: true },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ connected: 1 });
      const credentials = toolbox.database.sqlite
        .prepare('SELECT abs_user_id FROM abs_user_credentials')
        .all();
      expect(credentials).toEqual([{ abs_user_id: 'alice' }]);
      const users = await toolbox.fastify.inject(`/api/servers/${serverId}/users`);
      expect(users.json()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            userId: 'admin',
            selected: false,
            usesPrimaryConnection: true,
            socketConnected: true,
          }),
          expect.objectContaining({
            userId: 'alice',
            usesPrimaryConnection: false,
            socketConnected: true,
          }),
        ]),
      );
      const capture = await toolbox.fastify.inject(`/api/servers/${serverId}/user-capture`);
      expect(capture.json().selectedUserIds).toEqual(['alice']);
      abs.io.to('admin').emit('user_item_progress_updated', {
        data: {
          userId: 'admin',
          libraryItemId: 'book',
          progress: 0.5,
          isFinished: false,
          lastUpdate: 1_795_000_000_000,
        },
      });
      abs.io.to('admin').emit('user_item_progress_updated', {
        data: {
          userId: 'admin',
          libraryItemId: 'book',
          progress: 1,
          isFinished: true,
          lastUpdate: 1_795_000_000_001,
        },
      });
      abs.io.to('admin').emit('user_session_closed', 'primary-session');
      await vi.waitFor(() => {
        expect(
          toolbox.database.sqlite
            .prepare(
              "SELECT is_finished FROM abs_user_media_state WHERE user_id = 'admin' AND library_item_id = 'book'",
            )
            .get(),
        ).toEqual({ is_finished: 1 });
        expect(
          toolbox.database.sqlite
            .prepare(
              "SELECT COUNT(*) AS count FROM abs_event_log WHERE event_name = 'user_session_closed' AND abs_user_id = 'admin'",
            )
            .get(),
        ).toEqual({ count: 1 });
      });
      expect(
        toolbox.database.sqlite
          .prepare(
            "SELECT COUNT(*) AS count FROM abs_event_log WHERE event_name = 'user_item_progress_updated' AND abs_user_id = 'admin'",
          )
          .get(),
      ).toEqual({ count: 2 });
    },
  );

  it('deduplicates general notifications before sending, including overlapping rules and custom events', async () => {
    const abs = await fakeAbsServer();
    const { toolbox, serverId } = await connectedToolbox(abs.url, 27);
    const channel = await toolbox.fastify.inject({
      method: 'POST',
      url: '/api/notifications/channels',
      payload: { provider: 'ntfy', name: 'Alerts', baseUrl: abs.url, topic: 'books' },
    });
    expect(channel.statusCode).toBe(201);
    for (const [eventType, body] of [
      ['abs.socket.log', '{{ payload.message }}'],
      ['abs.socket.future_event', '{{ payloadJson }}'],
    ]) {
      const template = await toolbox.fastify.inject({
        method: 'POST',
        url: '/api/notifications/templates',
        payload: { name: eventType, eventType, title: 'Event', body },
      });
      expect(template.statusCode).toBe(201);
      for (const name of ['First rule', 'Overlapping rule']) {
        const rule = await toolbox.fastify.inject({
          method: 'POST',
          url: '/api/notifications/automations',
          payload: {
            name,
            eventType,
            serverId,
            enabled: true,
            channelId: channel.json().id,
            templateId: template.json().id,
            condition: { type: 'group', operator: 'and', children: [] },
          },
        });
        expect(rule.statusCode).toBe(201);
      }
    }
    for (let index = 0; index < 3; index++) {
      abs.io.to('admin').emit('log', {
        timestamp: String(index),
        message: 'Repeated log',
        level: 2,
        levelName: 'INFO',
      });
      abs.io
        .to('admin')
        .emit('future_event', { userId: 'alice', message: 'Repeated custom event' });
    }
    abs.io.to('admin').emit('dedupe-test-sentinel', {});
    await vi.waitFor(() =>
      expect(
        toolbox.database.sqlite
          .prepare(
            "SELECT COUNT(*) AS count FROM abs_event_log WHERE event_name = 'dedupe-test-sentinel'",
          )
          .get(),
      ).toEqual({ count: 1 }),
    );
    await vi.waitFor(() => expect(abs.ntfyMessages).toHaveLength(2));
    expect(
      toolbox.database.sqlite
        .prepare('SELECT COUNT(*) AS count FROM notification_deliveries')
        .get(),
    ).toEqual({ count: 2 });
    abs.io
      .to('admin')
      .emit('log', { timestamp: 'next', message: 'Different log', level: 2, levelName: 'INFO' });
    abs.io.to('admin').emit('future_event', { userId: 'bob', message: 'Repeated custom event' });
    abs.io.to('admin').emit('dedupe-test-sentinel-2', {});
    await vi.waitFor(() =>
      expect(
        toolbox.database.sqlite
          .prepare(
            "SELECT COUNT(*) AS count FROM abs_event_log WHERE event_name = 'dedupe-test-sentinel-2'",
          )
          .get(),
      ).toEqual({ count: 1 }),
    );
    await vi.waitFor(() => expect(abs.ntfyMessages).toHaveLength(4));
    expect(
      toolbox.database.sqlite
        .prepare('SELECT COUNT(*) AS count FROM notification_deliveries')
        .get(),
    ).toEqual({ count: 4 });
  });

  it('edits a server and rotates its admin token after validating the replacement', async () => {
    const abs = await fakeAbsServer();
    const { toolbox, serverId } = await connectedToolbox(abs.url, 11);
    const original = toolbox.database.sqlite
      .prepare('SELECT admin_secret_id AS secretId FROM abs_servers WHERE id = ?')
      .get(serverId) as { secretId: string };

    const rejected = await toolbox.fastify.inject({
      method: 'PUT',
      url: `/api/servers/${serverId}`,
      payload: { name: 'Home ABS', url: abs.url, adminApiToken: 'invalid-token' },
    });
    expect(rejected.statusCode).toBe(422);

    const renamed = await toolbox.fastify.inject({
      method: 'PUT',
      url: `/api/servers/${serverId}`,
      payload: { name: 'Renamed ABS', url: abs.url },
    });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json().name).toBe('Renamed ABS');

    const replaced = await toolbox.fastify.inject({
      method: 'PUT',
      url: `/api/servers/${serverId}`,
      payload: { name: 'Renamed ABS', url: abs.url, adminApiToken: 'admin-token-next' },
    });
    expect(replaced.statusCode).toBe(200);

    await vi.waitFor(async () => {
      const status = await toolbox.fastify.inject('/api/system/status');
      expect(status.json().servers[0].adminSocketConnected).toBe(true);
      expect(status.json().servers[0].name).toBe('Renamed ABS');
    });

    const current = toolbox.database.sqlite
      .prepare('SELECT admin_secret_id AS secretId FROM abs_servers WHERE id = ?')
      .get(serverId) as { secretId: string };
    expect(current.secretId).not.toBe(original.secretId);
    expect(
      toolbox.database.sqlite.prepare('SELECT id FROM secrets WHERE id = ?').get(original.secretId),
    ).toBeUndefined();

    const capture = await toolbox.fastify.inject({
      method: 'PUT',
      url: `/api/servers/${serverId}/user-capture`,
      payload: { mode: 'selected', selectedUserIds: ['alice'], revokeManagedTokens: true },
    });
    expect(capture.statusCode).toBe(200);

    const rotatedWithUserCapture = await toolbox.fastify.inject({
      method: 'PUT',
      url: `/api/servers/${serverId}`,
      payload: { name: 'Renamed ABS', url: abs.url, adminApiToken: 'admin-token' },
    });
    expect(rotatedWithUserCapture.statusCode).toBe(200);

    await vi.waitFor(async () => {
      const status = await toolbox.fastify.inject('/api/system/status');
      expect(status.json().servers[0].userSocketsConnected).toBe(1);
    });
    expect(
      toolbox.database.sqlite
        .prepare('SELECT COUNT(*) AS count FROM abs_user_credentials WHERE server_id = ?')
        .get(serverId),
    ).toEqual({ count: 1 });

    const moved = await toolbox.fastify.inject({
      method: 'PUT',
      url: `/api/servers/${serverId}`,
      payload: { name: 'Renamed ABS', url: `${abs.url}/different-path` },
    });
    expect(moved.statusCode).toBe(422);
    expect(moved.json().error).toContain('Disable private user capture');
  });

  it('redacts credentials before an unknown event enters the explorer history', async () => {
    const abs = await fakeAbsServer();
    const { toolbox, serverId } = await connectedToolbox(abs.url, 10);

    abs.io.emit('new_abs_event', {
      title: 'Safe title',
      credentials: { apiKey: 'private-key' },
    });

    await vi.waitFor(async () => {
      const response = await toolbox.fastify.inject(`/api/events?serverId=${serverId}`);
      const events = z
        .array(z.object({ eventName: z.string(), payload: z.unknown(), domainEvent: z.unknown() }))
        .parse(response.json());
      const event = events.find((entry) => entry.eventName === 'new_abs_event');

      expect(event?.payload).toEqual({
        title: 'Safe title',
        credentials: '[REDACTED]',
      });
      expect(event?.domainEvent).toBeNull();
    });

    abs.io.emit('item_added', book('book-one', 'Narrator Y'));

    await vi.waitFor(async () => {
      const response = await toolbox.fastify.inject(`/api/events?serverId=${serverId}`);
      const events = z
        .array(z.object({ eventName: z.string(), domainEvent: z.unknown() }))
        .parse(response.json());
      const event = events.find((entry) => entry.eventName === 'item_added');

      expect(event?.domainEvent).toMatchObject({
        type: 'abs.library.item.added',
        item: { id: 'book-one', title: 'book-one' },
      });
    });
  });

  it('captures one user through a managed token and revokes only that token when disabled', async () => {
    const abs = await fakeAbsServer();
    const { toolbox, serverId } = await connectedToolbox(abs.url, 4);

    const enable = () =>
      toolbox.fastify.inject({
        method: 'PUT',
        url: `/api/servers/${serverId}/user-capture`,
        payload: { mode: 'selected', selectedUserIds: ['alice'], revokeManagedTokens: true },
      });
    const enabled = await Promise.all([enable(), enable()]);
    for (const response of enabled) {
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ mode: 'selected', connected: 1 });
    }
    expect(
      toolbox.database.sqlite.prepare('SELECT COUNT(*) AS count FROM abs_user_credentials').get(),
    ).toEqual({ count: 1 });

    abs.io.to('alice').emit('user_item_progress_updated', {
      data: { userId: 'alice', libraryItemId: 'book-1', progress: 1, isFinished: true },
    });
    await vi.waitFor(() => {
      const state = toolbox.database.sqlite
        .prepare(
          'SELECT is_finished FROM abs_user_media_state WHERE server_id = ? AND user_id = ? AND library_item_id = ?',
        )
        .get(serverId, 'alice', 'book-1') as { is_finished: number } | undefined;
      expect(state?.is_finished).toBe(1);
    });

    const disabled = await toolbox.fastify.inject({
      method: 'PUT',
      url: `/api/servers/${serverId}/user-capture`,
      payload: { mode: 'disabled', selectedUserIds: [], revokeManagedTokens: true },
    });
    expect(disabled.statusCode).toBe(200);
    expect(abs.revokedKeys).toEqual(['managed-alice']);
    expect(
      toolbox.database.sqlite
        .prepare('SELECT COUNT(*) AS count FROM abs_user_credentials WHERE server_id = ?')
        .get(serverId),
    ).toEqual({ count: 0 });
  });

  it('maintains an AND collection from events and repairs missed changes after reconnect', async () => {
    const abs = await fakeAbsServer();
    abs.books.set('book-1', book('book-1', 'Narrator Y'));
    abs.books.set('book-2', book('book-2', 'Narrator Z'));

    const { toolbox, serverId } = await connectedToolbox(abs.url, 5);

    const smartList = await toolbox.fastify.inject({
      method: 'POST',
      url: '/api/smart-lists',
      payload: {
        serverId,
        libraryId: 'library',
        name: 'Author X with Narrator Y',
        scanMode: 'on-reconnect',
        target: { kind: 'collection' },
        rule: {
          type: 'group',
          operator: 'and',
          children: [
            {
              type: 'predicate',
              predicate: { field: 'author', operator: 'is', value: 'Author X' },
            },
            {
              type: 'predicate',
              predicate: { field: 'narrator', operator: 'is', value: 'Narrator Y' },
            },
          ],
        },
        order: { field: 'title', direction: 'asc' },
        enabled: true,
      },
    });
    expect(smartList.statusCode).toBe(201);
    await vi.waitFor(() => expect([...abs.collectionMembers]).toEqual(['book-1']));

    abs.books.set('book-2', book('book-2', 'Narrator Y'));
    abs.io.emit('item_updated', abs.books.get('book-2'));
    await vi.waitFor(() => expect(abs.collectionMembers).toEqual(new Set(['book-1', 'book-2'])));

    abs.removeCollection();
    await vi.waitFor(async () => {
      const response = await toolbox.fastify.inject('/api/smart-lists');
      expect(response.json()[0].status).toBe('target-missing');
    });

    abs.io.emit('item_updated', abs.books.get('book-1'));
    await vi.waitFor(() => expect(abs.collectionMembers).toEqual(new Set(['book-1', 'book-2'])));

    abs.books.delete('book-1');
    abs.io.emit('item_removed', { id: 'book-1', libraryId: 'library' });
    await vi.waitFor(() => expect([...abs.collectionMembers]).toEqual(['book-2']));

    const adminSocket = [...abs.io.sockets.sockets.values()].find((socket) =>
      socket.rooms.has('admin'),
    );
    expect(adminSocket).toBeDefined();
    adminSocket?.conn.close();
    abs.books.set('book-3', book('book-3', 'Narrator Y'));

    await vi.waitFor(() => expect(abs.collectionMembers).toEqual(new Set(['book-2', 'book-3'])), {
      timeout: 10_000,
    });
  });

  it('keeps default Smart Collections event-driven without listing library items', async () => {
    const abs = await fakeAbsServer();
    const { toolbox, serverId } = await connectedToolbox(abs.url, 29);
    const created = await toolbox.fastify.inject({
      method: 'POST',
      url: '/api/smart-lists',
      payload: {
        serverId,
        libraryId: 'library',
        name: 'Event books',
        target: { kind: 'collection' },
        rule: {
          type: 'predicate',
          predicate: { field: 'narrator', operator: 'is', value: 'Narrator Y' },
        },
        order: { field: 'title', direction: 'asc' },
        enabled: true,
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().scanMode).toBe('manual');
    abs.books.set('event-book', book('event-book', 'Narrator Y'));
    abs.io.emit('item_added', abs.books.get('event-book'));
    await vi.waitFor(() => expect(abs.collectionMembers).toEqual(new Set(['event-book'])));
    abs.io.emit('collection_updated', { id: 'collection-1' });
    await vi.waitFor(async () => {
      const events = await toolbox.database.db
        .selectFrom('abs_event_log')
        .select('event_name')
        .execute();
      expect(events.some((event) => event.event_name === 'collection_updated')).toBe(true);
    });
    expect(abs.inventoryRequests).toEqual([]);
    const jobs = await toolbox.fastify.inject('/api/jobs');
    expect(jobs.body).not.toContain('smart-list.reconcile');
  });

  it('waits for the first matching book before creating an ABS collection', async () => {
    const abs = await fakeAbsServer();
    const { toolbox, serverId } = await connectedToolbox(abs.url, 9);

    const created = await toolbox.fastify.inject({
      method: 'POST',
      url: '/api/smart-lists',
      payload: {
        serverId,
        libraryId: 'library',
        name: 'Books by Narrator Y',
        scanMode: 'on-boot',
        target: { kind: 'collection' },
        rule: {
          type: 'predicate',
          predicate: { field: 'narrator', operator: 'is', value: 'Narrator Y' },
        },
        order: { field: 'title', direction: 'asc' },
        enabled: true,
      },
    });
    expect(created.statusCode).toBe(201);

    await vi.waitFor(async () => {
      const response = await toolbox.fastify.inject('/api/smart-lists');
      expect(response.json()[0].status).toBe('waiting-for-first-match');
    });

    abs.books.set('first-book', book('first-book', 'Narrator Y'));
    abs.io.emit('item_added', abs.books.get('first-book'));

    await vi.waitFor(() => expect(abs.collectionMembers).toEqual(new Set(['first-book'])));
  });

  it('converts an added book and embeds metadata through durable jobs', async () => {
    const abs = await fakeAbsServer();
    abs.books.set('new-book', book('new-book', 'Narrator Y'));

    const { toolbox, serverId } = await connectedToolbox(abs.url, 6);

    const output = await toolbox.fastify.inject({
      method: 'POST',
      url: '/api/conversions/profiles',
      payload: {
        name: 'AAC stereo 64k',
        codec: 'aac',
        bitrateKbps: 64,
        channels: 2,
        embedMetadata: true,
      },
    });
    const outputId = z.object({ id: z.string() }).parse(output.json()).id;
    expect(output.statusCode).toBe(201);

    const condition = {
      codecs: ['mp3'],
      minBitrateKbps: 96,
      maxBitrateKbps: 320,
      channels: 2,
    };
    const input = await toolbox.fastify.inject({
      method: 'POST',
      url: '/api/conversions/input-profiles',
      payload: { name: 'MP3 stereo', condition },
    });
    const inputId = z.object({ id: z.string() }).parse(input.json()).id;
    expect(input.statusCode).toBe(201);

    const policy = await toolbox.fastify.inject({
      method: 'POST',
      url: '/api/conversions/policies',
      payload: {
        name: 'Audiobooks',
        serverId,
        libraryId: 'library',
        enabled: true,
        maxParallel: 1,
        startDelaySeconds: 0,
        dryRun: false,
      },
    });
    const policyId = z.object({ id: z.string() }).parse(policy.json()).id;
    expect(policy.statusCode).toBe(201);

    const rule = await toolbox.fastify.inject({
      method: 'POST',
      url: '/api/conversions/rules',
      payload: {
        policyId,
        position: 0,
        enabled: true,
        condition,
        inputProfileId: inputId,
        profileId: outputId,
      },
    });
    expect(rule.statusCode).toBe(201);

    abs.io.emit('item_added', abs.books.get('new-book'));

    await vi.waitFor(
      async () => {
        const runs = await toolbox.fastify.inject('/api/conversions/runs');
        expect(runs.json()).toEqual([
          expect.objectContaining({ libraryItemId: 'new-book', status: 'succeeded' }),
        ]);
      },
      { timeout: 10_000 },
    );
    expect(abs.encodeRequests).toEqual(['new-book']);
    expect(abs.metadataRequests).toEqual(['new-book']);
  });

  it('sends one ntfy message for a private unfinished-to-finished transition', async () => {
    const abs = await fakeAbsServer();
    abs.books.set('finished-book', book('finished-book', 'Narrator Y'));
    const { toolbox, serverId } = await connectedToolbox(abs.url, 7);

    const channel = await toolbox.fastify.inject({
      method: 'POST',
      url: '/api/notifications/channels',
      payload: { provider: 'ntfy', name: 'Book alerts', baseUrl: abs.url, topic: 'books' },
    });
    expect(channel.statusCode).toBe(201);
    const channelId = z.object({ id: z.string() }).parse(channel.json()).id;

    const template = await toolbox.fastify.inject({
      method: 'POST',
      url: '/api/notifications/templates',
      payload: {
        eventType: 'abs.user.media.finished',
        name: 'Book finished',
        title: '{{ user.username }} finished a book',
        body: '{{ media.title }} in {{ media.library.name }} on {{ session.device }} ({{ media.duration }} seconds)',
      },
    });
    expect(template.statusCode).toBe(201);
    const templateId = z.object({ id: z.string() }).parse(template.json()).id;

    const rule = await toolbox.fastify.inject({
      method: 'POST',
      url: '/api/notifications/automations',
      payload: {
        name: 'Alice finishes a book',
        eventType: 'abs.user.media.finished',
        serverId,
        condition: {
          type: 'predicate',
          predicate: { field: 'userId', operator: 'is', value: 'alice' },
        },
        enabled: true,
        channelId,
        templateId,
      },
    });
    expect(rule.statusCode).toBe(201);

    const capture = await toolbox.fastify.inject({
      method: 'PUT',
      url: `/api/servers/${serverId}/user-capture`,
      payload: { mode: 'selected', selectedUserIds: ['alice'], revokeManagedTokens: true },
    });
    expect(capture.statusCode).toBe(200);

    const timestamp = Date.now();
    const progress = (value: number, isFinished: boolean, offset: number) => ({
      sessionId: 'listening-session',
      deviceDescription: 'Living Room',
      data: {
        userId: 'alice',
        libraryItemId: 'finished-book',
        progress: value,
        duration: 3600,
        isFinished,
        lastUpdate: timestamp + offset,
      },
    });
    abs.io.to('alice').emit('user_item_progress_updated', progress(0.8, false, 0));
    abs.io.to('alice').emit('user_item_progress_updated', progress(1, true, 1));
    abs.io.to('alice').emit('user_item_progress_updated', progress(1, true, 2));

    await vi.waitFor(() => {
      const count = toolbox.database.sqlite
        .prepare(
          'SELECT COUNT(*) AS count FROM abs_event_log WHERE server_id = ? AND event_name = ?',
        )
        .get(serverId, 'user_item_progress_updated') as { count: number };
      expect(count.count).toBe(3);
    });
    await vi.waitFor(
      () =>
        expect(abs.ntfyMessages).toEqual([
          'finished-book in Audiobooks on Living Room (3600 seconds)',
        ]),
      {
        timeout: 10_000,
      },
    );
    await vi.waitFor(async () => {
      const deliveries = await toolbox.fastify.inject('/api/notifications/deliveries');
      expect(deliveries.json()).toEqual([expect.objectContaining({ status: 'sent' })]);
    });
  });

  it('delivers scoped log contains/equals rules and custom socket events', async () => {
    const abs = await fakeAbsServer();
    const { toolbox, serverId } = await connectedToolbox(abs.url, 18);
    await vi.waitFor(() => expect(abs.logListenerLevels).toEqual([0]));
    const anotherServer = await toolbox.fastify.inject({
      method: 'POST',
      url: '/api/servers',
      payload: { name: 'Other ABS', url: abs.url, adminApiToken: 'admin-token' },
    });
    expect(anotherServer.statusCode).toBe(201);
    await vi.waitFor(async () => {
      const status = await toolbox.fastify.inject('/api/system/status');
      expect(
        status
          .json()
          .servers.every(
            (server: { adminSocketConnected: boolean }) => server.adminSocketConnected,
          ),
      ).toBe(true);
    });
    const channel = await toolbox.fastify.inject({
      method: 'POST',
      url: '/api/notifications/channels',
      payload: { provider: 'ntfy', name: 'Logs', baseUrl: abs.url, topic: 'books' },
    });
    expect(channel.statusCode).toBe(201);
    for (const [name, eventType, operator, value, body] of [
      ['Contains', 'abs.socket.log', 'contains', 'scan', 'Contains: {{ payload.message }}'],
      ['Equals', 'abs.socket.log', 'is', 'Scan completed', 'Equals: {{ payload.message }}'],
      ['Custom', 'abs.socket.future_event', 'contains', 'hello', '{{ payloadJson }}'],
    ]) {
      const template = await toolbox.fastify.inject({
        method: 'POST',
        url: '/api/notifications/templates',
        payload: { name, eventType, title: '{{ server.name }}', body },
      });
      expect(template.statusCode).toBe(201);
      const rule = await toolbox.fastify.inject({
        method: 'POST',
        url: '/api/notifications/automations',
        payload: {
          name,
          eventType,
          serverId,
          enabled: true,
          channelId: channel.json().id,
          templateId: template.json().id,
          condition: {
            type: 'predicate',
            predicate: {
              field: name === 'Custom' ? 'payloadJson' : 'payload.message',
              operator,
              value,
            },
          },
        },
      });
      expect(rule.statusCode).toBe(201);
    }
    abs.io
      .to('admin')
      .emit('log', { timestamp: 'now', message: 'Scan completed', level: 2, levelName: 'INFO' });
    abs.io.to('admin').emit('log', {
      timestamp: 'now',
      message: 'Scan completed again',
      level: 2,
      levelName: 'INFO',
    });
    abs.io
      .to('admin')
      .emit('log', { timestamp: 'now', message: 'Unrelated message', level: 2, levelName: 'INFO' });
    abs.io.to('admin').emit('future_event', { message: 'hello', token: 'private-token' });
    await vi.waitFor(() => expect(abs.ntfyMessages).toHaveLength(4), { timeout: 10_000 });
    expect(abs.ntfyMessages).toEqual(
      expect.arrayContaining([
        'Contains: Scan completed',
        'Contains: Scan completed again',
        'Equals: Scan completed',
      ]),
    );
    const custom = abs.ntfyMessages.find((message) => message.startsWith('{'))!;
    expect(JSON.parse(custom)).toEqual({ message: 'hello', token: '[REDACTED]' });
    const deliveries = await toolbox.fastify.inject('/api/notifications/deliveries');
    await vi.waitFor(async () =>
      expect(
        (await toolbox.fastify.inject('/api/notifications/deliveries'))
          .json()
          .every((delivery: { status: string }) => delivery.status === 'sent'),
      ).toBe(true),
    );
    expect(deliveries.json()).toHaveLength(4);
  });

  it('notifies once when an admin stream event starts a new playback session', async () => {
    const abs = await fakeAbsServer();
    abs.books.set('playing-book', book('playing-book', 'Narrator Y'));
    abs.openSessions.set('alice', 'previous-session');
    const { toolbox, serverId } = await connectedToolbox(abs.url, 8);

    const channel = await toolbox.fastify.inject({
      method: 'POST',
      url: '/api/notifications/channels',
      payload: { provider: 'ntfy', name: 'Playback alerts', baseUrl: abs.url, topic: 'books' },
    });
    expect(channel.statusCode).toBe(201);
    const channelId = z.object({ id: z.string() }).parse(channel.json()).id;

    const template = await toolbox.fastify.inject({
      method: 'POST',
      url: '/api/notifications/templates',
      payload: {
        eventType: 'abs.user.playback.started',
        name: 'Playback started',
        title: '{{ user.username }} started listening',
        body: '{{ media.title }} on {{ session.device }}',
      },
    });
    expect(template.statusCode).toBe(201);
    const templateId = z.object({ id: z.string() }).parse(template.json()).id;

    const rule = await toolbox.fastify.inject({
      method: 'POST',
      url: '/api/notifications/automations',
      payload: {
        name: 'Alice starts playback',
        eventType: 'abs.user.playback.started',
        serverId,
        condition: {
          type: 'predicate',
          predicate: { field: 'userId', operator: 'is', value: 'alice' },
        },
        enabled: true,
        channelId,
        templateId,
      },
    });
    expect(rule.statusCode).toBe(201);

    const packet = {
      id: 'alice',
      username: 'Alice',
      session: {
        id: 'session-one',
        libraryItemId: 'playing-book',
        displayTitle: 'playing-book',
        duration: 3600,
        deviceInfo: { deviceName: 'Phone' },
      },
    };
    abs.io.to('admin').emit('user_stream_update', {
      ...packet,
      session: { ...packet.session, id: 'previous-session' },
    });
    abs.io.to('admin').emit('user_stream_update', packet);
    abs.io.to('admin').emit('user_stream_update', packet);

    await vi.waitFor(() => expect(abs.ntfyMessages).toEqual(['playing-book on Phone']), {
      timeout: 10_000,
    });
    await vi.waitFor(async () => {
      const deliveries = await toolbox.fastify.inject('/api/notifications/deliveries');
      expect(deliveries.json()).toHaveLength(1);
    });
  });
});
