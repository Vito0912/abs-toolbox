import { createServer } from 'node:http';
import { once } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Server as SocketIoServer } from 'socket.io';
import { AbsSocketConnection } from '@abs-toolbox/abs/connector';
import { InProcessDomainEventBus } from '@abs-toolbox/automation/events';
import type { DomainEvent } from '@abs-toolbox/contracts/domain';

const sockets: AbsSocketConnection[] = [];
const servers: SocketIoServer[] = [];

afterEach(async () => {
  for (const socket of sockets.splice(0)) {
    socket.close();
  }

  await Promise.all(
    servers
      .splice(0)
      .map(
        (server) =>
          new Promise<void>((resolve, reject) =>
            server.close((error) => (error ? reject(error) : resolve())),
          ),
      ),
  );
});

async function fakeAbs() {
  const httpServer = createServer();
  const io = new SocketIoServer(httpServer, { transports: ['websocket'] });
  const tokenUsers = new Map([
    ['admin-token', 'admin'],
    ['alice-token', 'alice'],
    ['bob-token', 'bob'],
  ]);

  io.on('connection', (socket) => {
    socket.on('auth', (token: string) => {
      const userId = tokenUsers.get(token);

      if (userId) {
        socket.join(userId);
        socket.emit('init', { userId });
      } else {
        socket.emit('auth_failed', { message: 'Invalid API token' });
      }
    });
  });

  httpServer.listen(0, '127.0.0.1');
  await once(httpServer, 'listening');
  servers.push(io);

  const address = httpServer.address();
  if (!address || typeof address === 'string') {
    throw new Error('Fake ABS did not bind to a TCP port');
  }

  return { io, url: `http://127.0.0.1:${address.port}` };
}

describe('ABS Socket.IO integration', () => {
  it('rejects an API token when ABS refuses Socket.IO authentication', async () => {
    const abs = await fakeAbs();
    const socket = new AbsSocketConnection(
      'server',
      abs.url,
      { kind: 'admin', userId: 'admin' },
      'invalid-token',
      new InProcessDomainEventBus(),
    );
    sockets.push(socket);

    await expect(socket.connect()).rejects.toThrow('ABS Socket.IO authentication failed');
    expect(socket.connected).toBe(false);
  });

  it('processes broadcasts once and isolates ordered private progress events', async () => {
    const abs = await fakeAbs();
    const bus = new InProcessDomainEventBus();
    const events: DomainEvent[] = [];
    const connectionChanged: boolean[] = [];

    bus.subscribe('abs.library.item.added', (event) => {
      events.push(event);
    });
    bus.subscribe('abs.user.progress.updated', (event) => {
      events.push(event);
    });
    bus.subscribe('abs.user.session.updated', (event) => {
      events.push(event);
    });
    bus.subscribe('toolbox.abs.connection.changed', (event) => {
      if (event.connectionKind === 'admin') {
        connectionChanged.push(event.connected);
      }
    });

    const admin = new AbsSocketConnection(
      'server',
      abs.url,
      { kind: 'admin', userId: 'admin' },
      'admin-token',
      bus,
    );
    const alice = new AbsSocketConnection(
      'server',
      abs.url,
      { kind: 'user', userId: 'alice' },
      'alice-token',
      bus,
    );
    const bob = new AbsSocketConnection(
      'server',
      abs.url,
      { kind: 'user', userId: 'bob' },
      'bob-token',
      bus,
    );
    sockets.push(admin, alice, bob);

    await Promise.all([admin.connect(), alice.connect(), bob.connect()]);
    await vi.waitFor(() => expect(connectionChanged).toEqual([true]));

    const item = {
      id: 'book-1',
      libraryId: 'library',
      media: { metadata: { title: 'Dune', authors: [{ name: 'Frank Herbert' }] } },
    };
    abs.io.emit('item_added', item);
    abs.io.to('alice').emit('user_item_progress_updated', {
      data: { userId: 'alice', libraryItemId: 'book-1', progress: 0.5, isFinished: false },
    });
    abs.io.to('alice').emit('user_item_progress_updated', {
      data: { userId: 'alice', libraryItemId: 'book-1', progress: 1, isFinished: true },
    });

    await vi.waitFor(() => expect(events).toHaveLength(3));
    expect(events.filter((event) => event.type === 'abs.library.item.added')).toHaveLength(1);
    expect(events.filter((event) => event.type === 'abs.user.progress.updated')).toEqual([
      expect.objectContaining({ userId: 'alice', progress: 0.5, isFinished: false }),
      expect.objectContaining({ userId: 'alice', progress: 1, isFinished: true }),
    ]);

    abs.io.to('admin').emit('user_stream_update', {
      id: 'alice',
      username: 'Alice',
      session: {
        id: 'session-one',
        libraryItemId: 'book-1',
        displayTitle: 'Dune',
        duration: 3600,
        deviceInfo: { deviceName: 'Phone' },
      },
    });
    await vi.waitFor(() =>
      expect(events.find((event) => event.type === 'abs.user.session.updated')).toMatchObject({
        userId: 'alice',
        sessionId: 'session-one',
        deviceDescription: 'Phone',
      }),
    );

    const adminSocket = [...abs.io.sockets.sockets.values()].find((socket) =>
      socket.rooms.has('admin'),
    );
    expect(adminSocket).toBeDefined();
    adminSocket?.conn.close();

    await vi.waitFor(() => expect(connectionChanged).toContain(false));
    await vi.waitFor(() => expect(connectionChanged).toEqual([true, false, true]), {
      timeout: 10_000,
    });
  });
});
