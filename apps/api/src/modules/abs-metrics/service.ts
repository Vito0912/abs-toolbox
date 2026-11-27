import { collectionError } from './collection-error.js';
import { liveUiSamples } from './live-data.js';
import { z } from 'zod';
import { createHash, timingSafeEqual } from 'node:crypto';
import { absMetricsInputSchema } from '@abs-toolbox/contracts/api';
import type { SqliteAbsMetricsRepository, SqliteServerRepository } from '@abs-toolbox/database';
import type { DomainEventBus, Unsubscribe } from '@abs-toolbox/automation/events';
import type { AbsServerService } from '../abs/server-service.js';
import { collectMetrics, renderMetrics } from './collector.js';
import type {
  AbsMetricsSettings,
  MetricSample,
  PendingMetricsRefresh,
  MetricScope,
  ServerMetricsSnapshot,
} from './types.js';

const userIdentitySchema = z.object({
  id: z.string().optional(),
  userId: z.string().optional(),
  data: z.object({ userId: z.string().optional() }).optional(),
});
function affectedUserId(payload: unknown, eventName: string): string | undefined {
  const parsed = userIdentitySchema.safeParse(payload);
  if (!parsed.success) {
    return undefined;
  }
  const explicit = parsed.data.data?.userId ?? parsed.data.userId;
  if (explicit) {
    return explicit;
  }
  return /^user_(added|updated|removed|online|offline|stream_update)$/.test(eventName)
    ? parsed.data.id
    : undefined;
}

const scopes: MetricScope[] = ['activity', 'profiles', 'libraries', 'users', 'server'];
export class AbsMetricsService {
  private settings: AbsMetricsSettings = {
    enabled: false,
    scanMode: 'on-reconnect',
    scanIntervalMinutes: 60,
    tokenHash: '',
  };
  private readonly snapshots = new Map<string, ServerMetricsSnapshot>();
  private readonly queued = new Map<string, PendingMetricsRefresh>();
  private readonly running = new Map<string, Promise<void>>();
  private readonly seen = new Set<string>();
  private subscriptions: Unsubscribe[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;
  private lastInterval = Date.now();
  private stopped = false;
  private abortController = new AbortController();

  constructor(
    private readonly repository: SqliteAbsMetricsRepository,
    private readonly servers: SqliteServerRepository,
    private readonly abs: Pick<AbsServerService, 'adminRestClient' | 'isConnected'>,
    private readonly bus: DomainEventBus,
  ) {}

  async start() {
    this.settings = await this.repository.settings();
    this.subscriptions = [
      this.bus.subscribe('toolbox.abs.connection.changed', (event) => {
        if (event.connectionKind !== 'admin' || !event.connected) {
          return;
        }
        const initial = !this.seen.has(event.serverId);
        this.seen.add(event.serverId);
        if (initial || this.settings.scanMode === 'on-reconnect') {
          this.queue(event.serverId, scopes);
        }
      }),
      this.bus.subscribe('abs.socket.event', (event) => {
        if (event.connectionKind !== 'admin') {
          if (
            event.eventName === 'user_updated' ||
            event.eventName === 'user_item_progress_updated' ||
            event.eventName === 'user_session_closed'
          ) {
            this.queue(
              event.serverId,
              ['profiles', 'users', 'activity'],
              affectedUserId(event.payload, event.eventName) ?? event.socketUserId,
            );
          }
          return;
        }
        const name = event.eventName;
        if (/^(user_|session_|stream_)/.test(name)) {
          this.queue(event.serverId, ['server'], undefined, 30_000);
        }
        if (/^(library|item|items|author|series|collection|scan)_/.test(name)) {
          this.queue(event.serverId, ['server', 'libraries']);
        }
        if (/^user_(added|updated|removed)$/.test(name)) {
          this.queue(
            event.serverId,
            ['profiles', 'users', 'activity'],
            affectedUserId(event.payload, event.eventName),
          );
        }
        if (/^user_(online|offline)$/.test(name)) {
          this.queue(
            event.serverId,
            ['profiles', 'users', 'activity'],
            affectedUserId(event.payload, event.eventName),
          );
        }
        if (/^(user_stream_update|user_session|session_|stream_|user_item_progress)/.test(name)) {
          this.queue(
            event.serverId,
            ['profiles', 'users', 'activity'],
            affectedUserId(event.payload, event.eventName),
          );
        }
      }),
    ];
    this.timer = setInterval(() => {
      void this.tick();
    }, 1000);
    this.timer.unref();
  }

  async state() {
    const servers = await this.servers.list();
    return {
      enabled: this.settings.enabled,
      scanMode: this.settings.scanMode,
      scanIntervalMinutes: this.settings.scanIntervalMinutes,
      tokenConfigured: Boolean(this.settings.tokenHash),
      servers: servers.map((server) => ({
        serverId: server.id,
        lastSync: this.snapshots.get(server.id)?.lastSync ?? null,
        error: this.snapshots.get(server.id)?.error ?? null,
        pending: this.isRunning(server.id) || this.queued.has(server.id),
      })),
    };
  }

  async data(serverId?: string, userId?: string) {
    if (!this.settings.enabled) {
      return { enabled: false, servers: [] };
    }
    const servers = (await this.servers.list()).filter(
      (server) => !serverId || server.id === serverId,
    );

    return {
      enabled: true,
      servers: servers.map((server) => {
        const snapshot = this.snapshots.get(server.id);
        return {
          serverId: server.id,
          name: server.name,
          userErrors: [...(snapshot?.cache.userProfileErrors ?? [])].map(([userId, message]) => ({
            userId,
            message,
          })),
          groups: scopes.map((name) => ({
            name,
            lastSync:
              snapshot?.groupLastSync[name] === undefined
                ? null
                : new Date(snapshot.groupLastSync[name]! * 1000).toISOString(),
            error: snapshot?.failedScopes.has(name) ?? false,
            samples: liveUiSamples(name, snapshot?.groups[name] ?? [], userId),
          })),
        };
      }),
    };
  }

  async save(input: unknown) {
    const value = absMetricsInputSchema.parse(input);
    const tokenHash = value.scrapeToken
      ? createHash('sha256').update(value.scrapeToken).digest('hex')
      : this.settings.tokenHash;
    if (value.enabled && !tokenHash) {
      throw new Error(
        'Set a scrape token with at least 16 characters before enabling the exporter',
      );
    }
    const wasEnabled = this.settings.enabled;
    this.settings = await this.repository.save({
      enabled: value.enabled,
      scanMode: value.scanMode,
      scanIntervalMinutes: value.scanIntervalMinutes,
      tokenHash,
    });
    this.lastInterval = Date.now();
    if (!value.enabled) {
      this.abortController.abort();
      this.queued.clear();
      await Promise.all(this.running.values());
      this.snapshots.clear();
    } else if (!wasEnabled) {
      this.abortController = new AbortController();
      await this.sync();
    }
    return this.state();
  }

  async sync() {
    if (!this.settings.enabled || this.stopped) {
      return false;
    }
    for (const server of await this.servers.list()) {
      this.queue(server.id, scopes);
    }
    return true;
  }

  private isRunning(serverId: string) {
    return this.running.has(`${serverId}:live`) || this.running.has(`${serverId}:history`);
  }

  private queue(serverId: string, requested: MetricScope[], userId?: string, delay = 0) {
    if (!this.settings.enabled || this.stopped) {
      return;
    }
    const pending = this.queued.get(serverId) ?? {
      scopes: new Set<MetricScope>(),
      readyAt: new Map<MetricScope, number>(),
      userIds: new Map<MetricScope, Set<string> | null>(),
    };
    for (const scope of requested) {
      pending.scopes.add(scope);
      pending.readyAt.set(
        scope,
        Math.min(pending.readyAt.get(scope) ?? Infinity, Date.now() + delay),
      );
    }
    for (const scope of requested.filter((scope) => scope === 'profiles' || scope === 'users')) {
      const ids = pending.userIds.get(scope);
      if (!userId || ids === null) {
        pending.userIds.set(scope, null);
      } else {
        const next = ids ?? new Set<string>();
        next.add(userId);
        pending.userIds.set(scope, next);
      }
    }
    this.queued.set(serverId, pending);
  }

  private async tick() {
    if (this.stopped || !this.settings.enabled) {
      return;
    }
    if (
      this.settings.scanMode === 'interval' &&
      Date.now() - this.lastInterval >= this.settings.scanIntervalMinutes * 60_000
    ) {
      this.lastInterval = Date.now();
      await this.sync();
    }
    for (const [serverId, pending] of this.queued) {
      if (!this.abs.isConnected(serverId)) {
        continue;
      }
      for (const channel of ['live', 'history'] as const) {
        const key = `${serverId}:${channel}`;
        if (this.running.has(key)) {
          continue;
        }
        const ready = [...pending.scopes].filter(
          (scope) =>
            (pending.readyAt.get(scope) ?? 0) <= Date.now() &&
            (scope === 'activity' || scope === 'profiles') === (channel === 'live'),
        );
        if (!ready.length) {
          continue;
        }
        const userScope = channel === 'live' ? 'profiles' : 'users';
        const userIds = pending.userIds.get(userScope) ?? null;
        for (const scope of ready) {
          pending.scopes.delete(scope);
          pending.readyAt.delete(scope);
          pending.userIds.delete(scope);
        }
        if (pending.scopes.size === 0) {
          this.queued.delete(serverId);
        }
        const work = this.collect(serverId, ready, userIds).finally(() => this.running.delete(key));
        this.running.set(key, work);
      }
    }
  }

  private async collect(serverId: string, requested: MetricScope[], userIds: Set<string> | null) {
    const snapshot: ServerMetricsSnapshot = this.snapshots.get(serverId) ?? {
      groups: {},
      groupLastSync: {},
      lastSync: null,
      error: null,
      failedScopes: new Set<MetricScope>(),
      groupErrors: {},
      cache: { userSessions: new Map() },
    };
    this.snapshots.set(serverId, snapshot);
    try {
      const rest = await this.abs.adminRestClient(serverId, this.abortController.signal);
      for (const scope of requested) {
        if (!this.settings.enabled || this.stopped) {
          return;
        }
        try {
          const cache = {
            userSessions: new Map(snapshot.cache.userSessions),
            userErrors: new Map(snapshot.cache.userErrors ?? []),
            userProfileErrors: new Map(snapshot.cache.userProfileErrors ?? []),
          };
          const samples = await collectMetrics(rest, scope, snapshot.groups[scope], userIds, cache);
          if (!this.settings.enabled || this.stopped) {
            return;
          }
          snapshot.groups[scope] = samples;
          snapshot.groupLastSync[scope] = Date.now() / 1000;
          snapshot.lastSync = new Date().toISOString();
          if (scope === 'users') {
            snapshot.cache.userSessions = cache.userSessions;
            snapshot.cache.userErrors = cache.userErrors;
          }
          if (scope === 'profiles') {
            snapshot.cache.userProfileErrors = cache.userProfileErrors;
          }
          if (
            (scope === 'users' && cache.userErrors.size > 0) ||
            (scope === 'profiles' && cache.userProfileErrors.size > 0)
          ) {
            snapshot.failedScopes.add(scope);
            snapshot.groupErrors[scope] =
              [
                ...(scope === 'profiles' ? cache.userProfileErrors : cache.userErrors).values(),
              ][0] ?? 'ABS user metrics failed.';
          } else {
            snapshot.failedScopes.delete(scope);
            delete snapshot.groupErrors[scope];
          }
        } catch (error) {
          snapshot.failedScopes.add(scope);
          snapshot.groupErrors[scope] = collectionError(error);
        }
      }
      const successfulTimes = Object.values(snapshot.groupLastSync);
      if (successfulTimes.length > 0) {
        snapshot.lastSync = new Date(Math.max(...successfulTimes) * 1000).toISOString();
      }
    } catch (error) {
      for (const scope of requested) {
        snapshot.failedScopes.add(scope);
        snapshot.groupErrors[scope] = collectionError(error);
      }
    }
    snapshot.error = snapshot.failedScopes.size
      ? [...snapshot.failedScopes]
          .map((scope) => `${scope}: ${snapshot.groupErrors[scope] ?? 'Refresh failed.'}`)
          .join(' ')
      : null;
  }

  async export(authorization: string | undefined) {
    if (!this.settings.enabled) {
      return { status: 404, body: 'ABS metrics disabled\n' };
    }
    const candidate = createHash('sha256')
      .update(authorization?.startsWith('Bearer ') ? authorization.slice(7) : '')
      .digest();
    const expected = Buffer.from(this.settings.tokenHash, 'hex');
    if (expected.length !== candidate.length || !timingSafeEqual(expected, candidate)) {
      return { status: 401, body: 'Scrape token required\n' };
    }
    const samples: MetricSample[] = [];
    const servers = await this.servers.list();
    for (const server of servers) {
      const snapshot = this.snapshots.get(server.id);
      const labels = { server_id: server.id, server_name: server.name };
      const health = {
        connected: Number(this.abs.isConnected(server.id)),
        sync_success: Number(Boolean(snapshot?.lastSync) && !snapshot?.error),
        sync_pending: Number(this.isRunning(server.id) || this.queued.has(server.id)),
      };
      for (const [name, value] of Object.entries(health)) {
        samples.push({
          name: `audiobookshelf_exporter_${name}`,
          help: `ABS exporter ${name.replaceAll('_', ' ')}.`,
          value,
          labels,
        });
      }
      for (const scope of scopes) {
        samples.push({
          name: 'audiobookshelf_exporter_group_sync_success',
          help: 'Whether an ABS metric group has a successful snapshot without a subsequent failure.',
          value: Number(
            snapshot?.groupLastSync[scope] !== undefined && !snapshot?.failedScopes.has(scope),
          ),
          labels: { ...labels, group: scope },
        });
        const syncedAt = snapshot?.groupLastSync[scope];
        if (syncedAt !== undefined) {
          samples.push({
            name: 'audiobookshelf_exporter_group_last_sync_timestamp_seconds',
            help: 'Last successful refresh time for this ABS metric group.',
            value: syncedAt,
            labels: { ...labels, group: scope },
          });
        }
      }
      if (snapshot?.lastSync) {
        samples.push({
          name: 'audiobookshelf_exporter_last_sync_timestamp_seconds',
          help: 'Last successful ABS metrics refresh.',
          value: Date.parse(snapshot.lastSync) / 1000,
          labels,
        });
      }
      for (const group of Object.values(snapshot?.groups ?? {})) {
        for (const sample of group) {
          samples.push({ ...sample, labels: { ...labels, ...sample.labels } });
        }
      }
    }
    return { status: 200, body: renderMetrics(samples) };
  }

  async stop() {
    this.stopped = true;
    this.abortController.abort();
    clearInterval(this.timer);
    for (const unsubscribe of this.subscriptions) {
      unsubscribe();
    }
    this.queued.clear();
    await Promise.all(this.running.values());
    this.snapshots.clear();
    this.seen.clear();
  }
}
