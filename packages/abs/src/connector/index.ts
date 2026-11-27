import { io, type Socket } from 'socket.io-client';
import {
  routeAbsPacket,
  progressSchema,
  userStreamSchema,
  type AbsConnectionIdentity,
  type AbsEventEnvelope,
} from '@abs-toolbox/contracts/abs-ws';
import type { DomainEvent } from '@abs-toolbox/contracts/domain';
import type { DomainEventBus } from '@abs-toolbox/automation/events';
import { z } from 'zod';
import { normalizeLibraryItem } from '../normalization/index.js';
import type { AbsConnectionCallbacks } from './types.js';
export type { AbsConnectionCallbacks, AbsLogMessage } from './types.js';

const initSchema = z.object({ userId: z.string().min(1) });
const authFailedSchema = z.object({ message: z.string().optional() });
const logSchema = z.object({
  timestamp: z.string(),
  source: z.string(),
  message: z.string(),
  levelName: z.string(),
  level: z.number(),
});

export function socketEndpoint(serverUrl: string): { origin: string; path: string } {
  const url = new URL(serverUrl);
  const basePath = url.pathname.replace(/\/+$/, '');
  return { origin: url.origin, path: `${basePath}/socket.io` };
}

export class AbsSocketConnection {
  private socket: Socket | null = null;
  private authenticated = false;
  private wasAuthenticated = false;
  private closed = false;
  private eventQueue: Promise<void> = Promise.resolve();

  constructor(
    readonly serverId: string,
    readonly serverUrl: string,
    readonly identity: AbsConnectionIdentity,
    private readonly apiToken: string,
    private readonly bus: DomainEventBus,
    private readonly callbacks: AbsConnectionCallbacks = {},
  ) {}

  get connected(): boolean {
    return this.authenticated;
  }

  private dispatch(promise: Promise<unknown>): void {
    void promise.catch((error) => this.callbacks.onError?.(error));
  }

  private enqueueEvent(handle: () => Promise<void>): void {
    this.eventQueue = this.eventQueue
      .catch(() => undefined)
      .then(async () => {
        if (!this.closed) {
          await handle();
        }
      })
      .catch((error: unknown) => {
        this.callbacks.onError?.(error);
      });
  }

  async connect(): Promise<void> {
    if (this.socket) {
      return;
    }
    const endpoint = socketEndpoint(this.serverUrl);
    const socket = io(endpoint.origin, {
      path: endpoint.path,
      autoConnect: false,
      reconnection: true,
      transports: ['websocket'],
    });
    this.socket = socket;
    let fatal = false;
    const initial = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error('ABS Socket.IO authentication timed out')),
        15_000,
      );
      const succeed = () => {
        clearTimeout(timeout);
        resolve();
      };
      const fail = (error: Error) => {
        clearTimeout(timeout);
        reject(error);
      };
      socket.once('init', (payload: unknown) => {
        const parsed = initSchema.safeParse(payload);
        if (!parsed.success || parsed.data.userId !== this.identity.userId) {
          fatal = true;
          return fail(new Error('ABS Socket.IO authenticated as an unexpected user'));
        }
        succeed();
      });
      socket.once('auth_failed', (payload: unknown) => {
        fatal = true;
        const message = authFailedSchema.safeParse(payload).success
          ? authFailedSchema.parse(payload).message
          : undefined;
        fail(
          new Error(
            message
              ? `ABS Socket.IO authentication failed: ${message}. This ABS version may not support API-token Socket.IO authentication.`
              : 'This Audiobookshelf version does not support API-token Socket.IO authentication required by Audiobookshelf Toolbox.',
          ),
        );
      });
      socket.once('connect_error', (error: Error) => fail(error));
    });
    socket.on('connect', () => {
      socket.emit('auth', this.apiToken);
    });
    socket.on('init', (payload: unknown) => {
      const parsed = initSchema.safeParse(payload);
      if (!parsed.success || parsed.data.userId !== this.identity.userId) {
        return;
      }
      const reconnect = this.wasAuthenticated;
      this.authenticated = true;
      this.wasAuthenticated = true;
      this.enqueueEvent(async () => {
        await this.bus.publish({
          type: 'toolbox.abs.connection.changed',
          serverId: this.serverId,
          connectionKind: this.identity.kind,
          userId: this.identity.userId,
          connected: true,
          occurredAt: new Date().toISOString(),
        });
        await this.callbacks.onAuthenticated?.(this.identity, reconnect);
      });
    });
    socket.on('disconnect', () => {
      if (this.closed) {
        return;
      }
      this.authenticated = false;
      this.dispatch(
        this.bus.publish({
          type: 'toolbox.abs.connection.changed',
          serverId: this.serverId,
          connectionKind: this.identity.kind,
          userId: this.identity.userId,
          connected: false,
          occurredAt: new Date().toISOString(),
        }),
      );
      if (this.callbacks.onDisconnected) {
        this.dispatch(Promise.resolve().then(() => this.callbacks.onDisconnected?.(this.identity)));
      }
    });
    socket.onAny((eventName: string, payload: unknown) => {
      if (eventName === 'log') {
        const log = logSchema.safeParse(payload);
        if (log.success && this.callbacks.onLog) {
          this.dispatch(Promise.resolve().then(() => this.callbacks.onLog?.(log.data)));
        }
      }
      const envelope = routeAbsPacket(this.serverId, this.identity, eventName, payload);
      if (!envelope) {
        return;
      }
      this.enqueueEvent(async () => {
        await this.callbacks.onEnvelope?.(envelope);
        if (envelope.validation !== 'valid') {
          return;
        }

        const domainEvent = normalizeAbsEvent(envelope);
        if (domainEvent) {
          await this.bus.publish(domainEvent);
        }
      });
    });
    socket.connect();
    try {
      await initial;
    } catch (error) {
      if (fatal) {
        this.close();
      }
      throw error;
    }
  }

  close(): void {
    this.closed = true;
    this.authenticated = false;
    this.socket?.removeAllListeners();
    this.socket?.disconnect();
    this.socket = null;
  }

  setLogListener(level: number | null): void {
    if (this.identity.kind !== 'admin' || !this.authenticated) {
      return;
    }
    if (level === null) {
      this.socket?.emit('remove_log_listener');
    } else {
      this.socket?.emit('set_log_listener', level);
    }
  }
}

export function normalizeAbsEvent(envelope: AbsEventEnvelope): DomainEvent | null {
  if (envelope.validation !== 'valid') {
    return null;
  }
  const occurredAt = envelope.receivedAt.toISOString();
  if (envelope.eventName === 'item_added' || envelope.eventName === 'item_updated') {
    const item = normalizeLibraryItem(envelope.payload);
    if (!item) {
      return null;
    }
    return {
      type:
        envelope.eventName === 'item_added' ? 'abs.library.item.added' : 'abs.library.item.updated',
      serverId: envelope.serverId,
      item,
      occurredAt,
    };
  }
  if (envelope.eventName === 'item_removed') {
    const parsed = z.object({ id: z.string(), libraryId: z.string() }).safeParse(envelope.payload);
    if (!parsed.success) {
      return null;
    }
    return {
      type: 'abs.library.item.removed',
      serverId: envelope.serverId,
      libraryId: parsed.data.libraryId,
      itemId: parsed.data.id,
      occurredAt,
    };
  }
  if (
    envelope.eventName === 'collection_added' ||
    envelope.eventName === 'collection_updated' ||
    envelope.eventName === 'collection_removed'
  ) {
    const parsed = z.object({ id: z.string() }).safeParse(envelope.payload);
    if (!parsed.success) {
      return null;
    }
    return {
      type:
        envelope.eventName === 'collection_added'
          ? 'abs.collection.added'
          : envelope.eventName === 'collection_updated'
            ? 'abs.collection.updated'
            : 'abs.collection.removed',
      serverId: envelope.serverId,
      collectionId: parsed.data.id,
      occurredAt,
    };
  }
  if (
    envelope.eventName === 'user_added' ||
    envelope.eventName === 'user_updated' ||
    envelope.eventName === 'user_removed'
  ) {
    const parsed = z.object({ id: z.string() }).safeParse(envelope.payload);
    if (!parsed.success) {
      return null;
    }

    return {
      type: 'abs.user.catalog.changed',
      serverId: envelope.serverId,
      userId: parsed.data.id,
      change: envelope.eventName.slice('user_'.length) as 'added' | 'updated' | 'removed',
      occurredAt,
    };
  }
  if (envelope.eventName === 'user_item_progress_updated') {
    const parsed = progressSchema.safeParse(envelope.payload);
    if (!parsed.success || !parsed.data.data.libraryItemId) {
      return null;
    }
    const sourceUpdatedAt = parsed.data.data.lastUpdate
      ? new Date(parsed.data.data.lastUpdate).toISOString()
      : occurredAt;
    return {
      type: 'abs.user.progress.updated',
      serverId: envelope.serverId,
      userId: envelope.connection.userId,
      itemId: parsed.data.data.libraryItemId,
      episodeId: parsed.data.data.episodeId ?? null,
      progress: parsed.data.data.progress,
      currentTime: parsed.data.data.currentTime ?? null,
      duration: parsed.data.data.duration ?? null,
      isFinished: parsed.data.data.isFinished,
      sourceUpdatedAt,
      sessionId: parsed.data.sessionId ?? null,
      deviceDescription: parsed.data.deviceDescription ?? null,
      occurredAt,
    };
  }
  if (envelope.eventName === 'user_online' || envelope.eventName === 'user_offline') {
    const parsed = userStreamSchema.safeParse(envelope.payload);
    if (!parsed.success) return null;
    return {
      type: 'abs.user.presence.changed',
      serverId: envelope.serverId,
      userId: parsed.data.id,
      username: parsed.data.username ?? null,
      online: envelope.eventName === 'user_online',
      occurredAt,
    };
  }
  if (envelope.eventName === 'user_stream_update') {
    const parsed = userStreamSchema.safeParse(envelope.payload);

    if (!parsed.success) {
      return null;
    }

    const session = parsed.data.session;
    return {
      type: 'abs.user.session.updated',
      serverId: envelope.serverId,
      userId: parsed.data.id,
      username: parsed.data.username ?? null,
      sessionId: session?.id ?? null,
      itemId: session?.libraryItemId ?? null,
      itemTitle: session?.displayTitle ?? null,
      duration: session?.duration ?? null,
      deviceDescription: session?.deviceInfo?.deviceName ?? session?.deviceInfo?.clientName ?? null,
      occurredAt,
    };
  }
  if (envelope.eventName === 'task_finished') {
    const parsed = z
      .object({
        id: z.string(),
        action: z.string(),
        data: z.object({ libraryItemId: z.string().optional() }).passthrough(),
        isFailed: z.boolean(),
        error: z.string().nullable().optional(),
      })
      .safeParse(envelope.payload);
    if (!parsed.success) {
      return null;
    }
    return {
      type: 'abs.task.finished',
      serverId: envelope.serverId,
      taskId: parsed.data.id,
      action: parsed.data.action,
      itemId: parsed.data.data.libraryItemId ?? null,
      failed: parsed.data.isFailed,
      error: parsed.data.error ?? null,
      occurredAt,
    };
  }
  return null;
}

export class AbsServerConnection {
  readonly users = new Map<string, AbsSocketConnection>();
  constructor(readonly admin: AbsSocketConnection) {}
  async connectAdmin(): Promise<void> {
    await this.admin.connect();
  }
  async addUser(userId: string, socket: AbsSocketConnection): Promise<void> {
    await socket.connect();
    this.users.set(userId, socket);
  }
  removeUser(userId: string): void {
    this.users.get(userId)?.close();
    this.users.delete(userId);
  }
  close(): void {
    this.admin.close();
    for (const socket of this.users.values()) {
      socket.close();
    }
    this.users.clear();
  }
}
