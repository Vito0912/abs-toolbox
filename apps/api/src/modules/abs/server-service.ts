import { AbsRestClient } from '@abs-toolbox/abs/rest';
import { AbsServerConnection, AbsSocketConnection } from '@abs-toolbox/abs/connector';
import type { DomainEventBus, Unsubscribe } from '@abs-toolbox/automation/events';
import { InProcessDomainEventBus } from '@abs-toolbox/automation/events';
import {
  SqliteLibraryStateRepository,
  EncryptedSecretRepository,
  parseMasterKey,
  SqliteAbsUserRepository,
  SqliteUserProgressRepository,
  type ManagedAbsUserCredential,
  type StoredAbsServer,
  type SqliteServerRepository,
  type SqliteAbsEventRepository,
} from '@abs-toolbox/database';
import type { ToolboxMetrics } from '@abs-toolbox/automation/observability';
import type { Server as SocketIoServer } from 'socket.io';
import type { ToolboxClientEvents, ToolboxServerEvents } from '@abs-toolbox/contracts/realtime';
import type { FastifyBaseLogger } from 'fastify';
import type { DatabaseHandle } from '@abs-toolbox/database';
import type {
  LibraryStateObserverFactory,
  ServerInput,
  ServerTestResult,
  ServerUpdateInput,
} from './types.js';
import { AbsEventRecorder } from './event-recorder.js';
export type { ServerInput, ServerTestResult, ServerUpdateInput } from './types.js';

type CaptureConfiguration = {
  mode: 'disabled' | 'all' | 'selected';
  selectedUserIds: string[];
  revokeManagedTokens: boolean;
};

export class AbsServerService {
  private libraryStateObserver: LibraryStateObserverFactory | undefined;
  private readonly libraryStateRepository: SqliteLibraryStateRepository;
  private readonly connections = new Map<string, AbsServerConnection>();
  private readonly errors = new Map<string, string>();
  private readonly secrets: EncryptedSecretRepository | null;
  private readonly users: SqliteAbsUserRepository;
  private readonly progress: SqliteUserProgressRepository;
  private readonly eventRecorder: AbsEventRecorder;
  private readonly userReconciliations = new Map<string, Promise<void>>();
  private userCatalogSubscription: Unsubscribe | null = null;
  private readonly setupRetries = new Map<string, ReturnType<typeof setTimeout>>();
  private closed = false;

  constructor(
    database: DatabaseHandle,
    private readonly repository: SqliteServerRepository,
    masterKey: string | undefined,
    private readonly bus: DomainEventBus,
    private readonly io: SocketIoServer<ToolboxClientEvents, ToolboxServerEvents>,
    private readonly metrics: ToolboxMetrics,
    private readonly logger: FastifyBaseLogger,
    events: SqliteAbsEventRepository,
    private readonly configuredCapture: ReadonlyMap<string, CaptureConfiguration> = new Map(),
  ) {
    this.secrets = masterKey
      ? new EncryptedSecretRepository(database.db, parseMasterKey(masterKey))
      : null;
    this.libraryStateRepository = new SqliteLibraryStateRepository(database.db);
    this.users = new SqliteAbsUserRepository(database.db);
    this.progress = new SqliteUserProgressRepository(database.db);
    this.eventRecorder = new AbsEventRecorder(events, io, metrics, logger, this.bus);
  }

  setLibraryStateObserver(factory: LibraryStateObserverFactory) {
    this.libraryStateObserver = factory;
  }

  get configuredForSecrets(): boolean {
    return this.secrets !== null;
  }
  isConnected(id: string): boolean {
    return this.connections.get(id)?.admin.connected ?? false;
  }
  getError(id: string): string | null {
    return this.errors.get(id) ?? null;
  }

  private async check(input: ServerInput): Promise<{ userId: string; result: ServerTestResult }> {
    const result: ServerTestResult = {
      rest: false,
      adminIdentity: false,
      socket: false,
      libraries: 0,
      error: null,
    };
    const rest = new AbsRestClient(input.url, input.adminApiToken);
    let userId = '';
    try {
      const user = await rest.currentUser();
      result.rest = true;
      if (user.type !== 'root' && user.type !== 'admin') {
        throw new Error('The main ABS credential must belong to an admin or root user');
      }
      result.adminIdentity = true;
      userId = user.id;
      result.libraries = (await rest.libraries()).libraries.length;
      const socket = new AbsSocketConnection(
        'setup-test',
        input.url,
        { kind: 'admin', userId },
        input.adminApiToken,
        new InProcessDomainEventBus(),
      );
      try {
        await socket.connect();
        result.socket = true;
      } finally {
        socket.close();
      }
    } catch (error) {
      result.error = error instanceof Error ? error.message : String(error);
    }
    return { userId, result };
  }

  async test(input: ServerInput): Promise<ServerTestResult> {
    return (await this.check(input)).result;
  }

  async create(input: ServerInput): Promise<StoredAbsServer> {
    if (!this.secrets) {
      throw new Error('APP_MASTER_KEY is required to store ABS credentials');
    }
    const { userId, result } = await this.check(input);
    if (!result.socket) {
      throw new Error(result.error ?? 'ABS connection test failed');
    }
    const adminSecretId = await this.secrets.save(input.adminApiToken);
    let server: StoredAbsServer;

    try {
      server = await this.repository.create({
        name: input.name,
        url: input.url,
        adminSecretId,
        adminAbsUserId: userId,
      });
    } catch (error) {
      await this.secrets.delete(adminSecretId);
      throw error;
    }

    this.startConnection(server);
    return server;
  }

  async update(id: string, input: ServerUpdateInput): Promise<StoredAbsServer | null> {
    const existing = await this.repository.get(id);
    if (!existing) {
      return null;
    }
    if (!this.secrets) {
      throw new Error('APP_MASTER_KEY is required to update ABS credentials');
    }

    const urlChanged = input.url !== existing.url;
    const reconnect = urlChanged || input.adminApiToken !== undefined;
    if (urlChanged) {
      const mode = await this.users.captureMode(id);
      const credentials = await this.users.credentials(id);
      if (mode !== 'disabled' || credentials.length > 0) {
        throw new Error(
          'Disable private user capture and revoke Toolbox-managed keys before changing the server URL',
        );
      }
    }

    let adminSecretId = existing.adminSecretId;
    let adminAbsUserId = existing.adminAbsUserId;
    if (reconnect) {
      const token = input.adminApiToken ?? (await this.secrets.get(existing.adminSecretId));
      if (!token) {
        throw new Error('Stored ABS admin token is missing');
      }

      const { userId, result } = await this.check({ ...input, adminApiToken: token });
      if (!result.socket) {
        throw new Error(result.error ?? 'ABS connection test failed');
      }
      adminAbsUserId = userId;

      if (input.adminApiToken !== undefined) {
        adminSecretId = await this.secrets.save(input.adminApiToken);
      }
    }

    let updated: StoredAbsServer | null;
    try {
      updated = await this.repository.update(id, {
        name: input.name,
        url: input.url,
        adminSecretId,
        adminAbsUserId,
        reconnect,
      });
    } catch (error) {
      if (adminSecretId !== existing.adminSecretId) {
        await this.secrets.delete(adminSecretId);
      }
      throw error;
    }

    if (!updated) {
      if (adminSecretId !== existing.adminSecretId) {
        await this.secrets.delete(adminSecretId);
      }
      return null;
    }
    if (adminSecretId !== existing.adminSecretId) {
      await this.secrets.delete(existing.adminSecretId).catch((error: unknown) => {
        this.logger.warn({ serverId: id, error }, 'Old ABS credential cleanup failed');
      });
    }
    if (urlChanged) await this.libraryStateRepository.clear(id);
    if (reconnect) {
      await this.replaceConnection(updated);
    }

    return updated;
  }

  private async replaceConnection(server: StoredAbsServer): Promise<void> {
    const previous = this.connections.get(server.id);
    if (previous) {
      if (previous.admin.connected) {
        this.metrics.adminSockets.dec();
      }
      for (const socket of previous.users.values()) {
        if (socket.connected) {
          this.metrics.userSockets.dec();
        }
      }

      previous.close();
      this.connections.delete(server.id);
      this.io.to('system').emit('system.status', { serverId: server.id, connected: false });
      try {
        await this.bus.publish({
          type: 'toolbox.abs.connection.changed',
          serverId: server.id,
          connectionKind: 'admin',
          userId: server.adminAbsUserId ?? '',
          connected: false,
          occurredAt: new Date().toISOString(),
        });
      } catch (error) {
        this.logger.warn({ serverId: server.id, error }, 'ABS disconnect event failed');
      }
    }

    this.errors.delete(server.id);
    this.startConnection(server);
  }

  async startStored(): Promise<void> {
    this.userCatalogSubscription = this.bus.subscribe('abs.user.catalog.changed', async (event) => {
      await this.reconcileUserConnections(event.serverId, event.change === 'removed');
    });

    for (const server of await this.repository.list()) {
      this.startConnection(server);
    }
  }

  private startConnection(server: StoredAbsServer): void {
    void this.repository
      .get(server.id)
      .then((current) => (current && !this.closed ? this.connectStored(current) : undefined))
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        this.errors.set(server.id, message);
        this.logger.error({ serverId: server.id, error }, 'ABS connection setup failed');
        if (!this.closed) {
          const previous = this.setupRetries.get(server.id);
          if (previous) clearTimeout(previous);
          const timer = setTimeout(() => {
            this.setupRetries.delete(server.id);
            if (!this.closed) this.startConnection(server);
          }, 30_000);
          timer.unref();
          this.setupRetries.set(server.id, timer);
        }
      });
  }

  async adminRestClient(serverId: string, signal?: AbortSignal): Promise<AbsRestClient> {
    const server = await this.repository.get(serverId);
    if (!server || !this.secrets) {
      throw new Error('ABS server or master key unavailable');
    }
    const token = await this.secrets.get(server.adminSecretId);
    if (!token) {
      throw new Error('Stored ABS token is missing');
    }
    return new AbsRestClient(server.url, token, signal, this.libraryStateObserver?.(serverId));
  }

  async cachedLibraryItem(serverId: string, itemId: string) {
    const item = await this.libraryStateRepository.get(serverId, itemId);
    return item && !item.removed ? item.normalized : null;
  }
  async userRestClient(serverId: string, userId: string): Promise<AbsRestClient> {
    const server = await this.repository.get(serverId);
    if (server?.adminAbsUserId === userId) return this.adminRestClient(serverId);
    const credential = (await this.users.credentials(serverId)).find(
      (entry) => entry.userId === userId,
    );
    if (!server || !credential || !this.secrets) {
      throw new Error('Managed ABS user credential is unavailable');
    }
    const token = await this.secrets.get(credential.secretId);
    if (!token) {
      throw new Error('Managed ABS user token is missing');
    }
    return new AbsRestClient(server.url, token);
  }

  async listUsers(serverId: string) {
    const rest = await this.adminRestClient(serverId);
    const remote = await rest.users();
    await this.users.syncUsers(
      serverId,
      remote.map((user) => ({ id: user.id, username: user.username ?? user.id, type: user.type })),
    );
    const capture = this.configuredCapture.get(serverId);
    if (capture) await this.users.setCapture(serverId, capture.mode, capture.selectedUserIds);
    const server = await this.repository.get(serverId);
    return (await this.users.users(serverId)).map((user) => ({
      ...user,
      selected: user.userId !== server?.adminAbsUserId && user.selected,
      usesPrimaryConnection: user.userId === server?.adminAbsUserId,
      socketConnected:
        user.userId === server?.adminAbsUserId
          ? this.isConnected(serverId)
          : (this.connections.get(serverId)?.users.get(user.userId)?.connected ?? false),
    }));
  }

  async configureUserCapture(
    serverId: string,
    mode: 'disabled' | 'all' | 'selected',
    selectedUserIds: string[],
    revokeManagedTokens: boolean,
  ): Promise<number> {
    const server = await this.repository.get(serverId);
    if (!server) {
      throw new Error('ABS server not found');
    }
    if (mode !== 'disabled') {
      await this.listUsers(serverId);
    }
    await this.users.setCapture(serverId, mode, selectedUserIds);
    await this.reconcileUserConnections(serverId, mode === 'disabled' && revokeManagedTokens);
    return [...(this.connections.get(serverId)?.users.values() ?? [])].filter(
      (socket) => socket.connected,
    ).length;
  }

  async userCaptureSettings(serverId: string) {
    const mode = await this.users.captureMode(serverId);
    const users = await this.users.users(serverId);
    const server = await this.repository.get(serverId);
    const connected = [...(this.connections.get(serverId)?.users.values() ?? [])].filter(
      (socket) => socket.connected,
    ).length;

    return {
      mode,
      selectedUserIds: users
        .filter(
          (user) => user.userId !== server?.adminAbsUserId && (mode === 'all' || user.selected),
        )
        .map((user) => user.userId),
      connected,
    };
  }

  private async baselineUser(serverId: string, userId: string): Promise<void> {
    const records = await (await this.userRestClient(serverId, userId)).mediaProgress();
    await this.progress.baseline(
      serverId,
      userId,
      records
        .filter((record) => record.libraryItemId !== null)
        .map((record) => ({
          itemId: record.libraryItemId ?? '',
          episodeId: record.episodeId,
          progress: record.progress,
          currentTime: record.currentTime,
          duration: record.duration,
          isFinished: record.isFinished,
          sourceUpdatedAt: record.lastUpdate ? new Date(record.lastUpdate).toISOString() : null,
        })),
    );
  }

  private async reconcileUserConnections(
    serverId: string,
    revokeManagedTokens = false,
  ): Promise<void> {
    const previous = this.userReconciliations.get(serverId) ?? Promise.resolve();
    const current = previous
      .catch(() => undefined)
      .then(() => this.reconcileUserConnectionsUnlocked(serverId, revokeManagedTokens));
    this.userReconciliations.set(serverId, current);
    try {
      await current;
    } finally {
      if (this.userReconciliations.get(serverId) === current)
        this.userReconciliations.delete(serverId);
    }
  }

  private async reconcileUserConnectionsUnlocked(
    serverId: string,
    revokeManagedTokens: boolean,
  ): Promise<void> {
    const connection = this.connections.get(serverId);
    const server = await this.repository.get(serverId);
    if (!connection || !server || !this.secrets) {
      return;
    }

    const mode = await this.users.captureMode(serverId);
    const remote = mode === 'disabled' ? [] : await this.listUsers(serverId);
    const desired = new Set(
      remote
        .filter(
          (user) => user.userId !== server.adminAbsUserId && (mode === 'all' || user.selected),
        )
        .map((user) => user.userId),
    );
    const credentials = await this.users.credentials(serverId);

    this.disconnectUnselected(connection, desired);
    await this.revokeUnselected(serverId, credentials, desired, revokeManagedTokens);

    for (const userId of desired) {
      if (connection.users.has(userId)) {
        continue;
      }
      await this.connectUser(server, connection, userId, credentials);
    }
  }

  private disconnectUnselected(
    connection: AbsServerConnection,
    desired: ReadonlySet<string>,
  ): void {
    for (const [userId, socket] of connection.users) {
      if (desired.has(userId)) {
        continue;
      }
      if (socket.connected) {
        this.metrics.userSockets.dec();
      }
      connection.removeUser(userId);
    }
  }

  private async revokeUnselected(
    serverId: string,
    credentials: readonly ManagedAbsUserCredential[],
    desired: ReadonlySet<string>,
    revoke: boolean,
  ): Promise<void> {
    if (!revoke || !this.secrets) {
      return;
    }

    const rest = await this.adminRestClient(serverId);

    for (const credential of credentials) {
      if (desired.has(credential.userId)) {
        continue;
      }

      await rest.deleteUserApiKey(credential.apiKeyId);
      await this.users.deleteCredential(credential.id);
      await this.secrets.delete(credential.secretId);
    }
  }

  private async connectUser(
    server: StoredAbsServer,
    connection: AbsServerConnection,
    userId: string,
    credentials: readonly ManagedAbsUserCredential[],
  ): Promise<void> {
    if (!this.secrets || userId === server.adminAbsUserId) {
      return;
    }

    let credential = credentials.find((entry) => entry.userId === userId);
    if (!credential) {
      const rest = await this.adminRestClient(server.id);
      const created = await rest.createUserApiKey(
        userId,
        `Audiobookshelf Toolbox (${server.name})`,
      );
      let secretId: string | null = null;

      try {
        secretId = await this.secrets.save(created.token);
        credential = await this.users.saveCredential(server.id, userId, created.id, secretId);
      } catch (error) {
        await rest.deleteUserApiKey(created.id);
        if (secretId) {
          await this.secrets.delete(secretId);
        }
        throw error;
      }
    }

    const token = await this.secrets.get(credential.secretId);
    if (!token) {
      throw new Error(`Managed token for ABS user ${userId} is missing`);
    }

    await this.baselineUser(server.id, userId);
    const socket = this.makeUserSocket(server, userId, token);

    try {
      await connection.addUser(userId, socket);
    } catch (error) {
      socket.close();
      this.logger.warn({ serverId: server.id, userId, error }, 'ABS user socket failed');
    }
  }

  private makeUserSocket(
    server: StoredAbsServer,
    userId: string,
    token: string,
  ): AbsSocketConnection {
    return new AbsSocketConnection(
      server.id,
      server.url,
      { kind: 'user', userId },
      token,
      this.bus,
      {
        onAuthenticated: async (_identity, reconnect) => {
          this.metrics.userSockets.inc();
          if (reconnect) {
            this.metrics.socketReconnects.inc({ kind: 'user' });
            await this.baselineUser(server.id, userId);
          }
        },
        onDisconnected: () => this.metrics.userSockets.dec(),
        onEnvelope: (envelope) => this.eventRecorder.record(envelope),
        onError: (error) =>
          this.logger.error(
            { serverId: server.id, userId, error },
            'ABS user event handling failed',
          ),
      },
    );
  }

  private async connectStored(server: StoredAbsServer): Promise<void> {
    if (this.connections.has(server.id)) {
      return;
    }
    if (!this.secrets) {
      this.errors.set(server.id, 'APP_MASTER_KEY is missing');
      return;
    }
    const token = await this.secrets.get(server.adminSecretId);
    if (!token) {
      this.errors.set(server.id, 'Stored ABS token is missing');
      return;
    }
    if (!server.adminAbsUserId) {
      const user = await new AbsRestClient(server.url, token).currentUser();
      if (user.type !== 'root' && user.type !== 'admin')
        throw new Error('The main ABS credential must belong to an admin or root user');
      if (this.closed) return;
      server = { ...server, adminAbsUserId: user.id };
      await this.repository.update(server.id, {
        name: server.name,
        url: server.url,
        adminSecretId: server.adminSecretId,
        adminAbsUserId: user.id,
        reconnect: true,
      });
    }
    if (this.closed) return;
    const socket = new AbsSocketConnection(
      server.id,
      server.url,
      { kind: 'admin', userId: server.adminAbsUserId! },
      token,
      this.bus,
      {
        onAuthenticated: async (_identity, reconnect) => {
          this.errors.delete(server.id);
          this.metrics.adminSockets.inc();
          if (reconnect) {
            this.metrics.socketReconnects.inc({ kind: 'admin' });
            await this.repository.setReconciliationRequired(server.id, true);
          }
          this.io.to('system').emit('system.status', { serverId: server.id, connected: true });
          socket.setLogListener(0);
          try {
            await this.baselineUser(server.id, server.adminAbsUserId!);
          } catch (error) {
            this.logger.warn(
              { serverId: server.id, error },
              'ABS primary user progress baseline failed',
            );
          }
          const capture = this.configuredCapture.get(server.id);
          await this.reconcileUserConnections(
            server.id,
            capture?.mode === 'disabled' && capture.revokeManagedTokens,
          );
        },
        onDisconnected: async () => {
          this.metrics.adminSockets.dec();
          await this.repository.setReconciliationRequired(server.id, true);
          this.io.to('system').emit('system.status', { serverId: server.id, connected: false });
        },
        onEnvelope: (envelope) => this.eventRecorder.record(envelope),
        onLog: (log) => {
          this.io.to(`logs:${server.id}`).emit('abs.log', { serverId: server.id, ...log });
        },
        onError: (error) =>
          this.logger.error({ serverId: server.id, error }, 'ABS event handling failed'),
      },
    );
    const connection = new AbsServerConnection(socket);
    this.connections.set(server.id, connection);
    try {
      await connection.connectAdmin();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.errors.set(server.id, message);
      this.logger.warn({ serverId: server.id, error: message }, 'ABS connection failed');
    }
  }

  close(): void {
    this.closed = true;
    for (const timer of this.setupRetries.values()) clearTimeout(timer);
    this.setupRetries.clear();
    this.userCatalogSubscription?.();
    this.userCatalogSubscription = null;
    for (const connection of this.connections.values()) {
      connection.close();
    }
    this.connections.clear();
  }

  setLogListener(serverId: string, enabled: boolean): void {
    this.connections.get(serverId)?.admin.setLogListener(0);
    void enabled;
  }
}
