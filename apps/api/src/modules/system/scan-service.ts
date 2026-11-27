import { z } from 'zod';
import { withAbsScanCache } from '@abs-toolbox/abs/rest';
import { DeferJobError } from '@abs-toolbox/automation/jobs';
import type { JobEngine } from '@abs-toolbox/automation/jobs';
import type { DomainEventBus, Unsubscribe } from '@abs-toolbox/automation/events';
import type { SqliteToolScanRepository } from '@abs-toolbox/database';
import type { ScanTarget } from '@abs-toolbox/contracts/api';
import type { ScanServices } from './types.js';

export const scanReasons = { startup: 1, reconnect: 2, interval: 4 } as const;

export function scanIsDue(target: ScanTarget, now: number): boolean {
  if (target.scanMode !== 'interval') return false;
  if (!target.lastScanAt) return true;
  const interval = target.scanIntervalMinutes * 60_000;
  return Math.floor(Date.parse(target.lastScanAt) / interval) < Math.floor(now / interval);
}

export class ToolScanService {
  private readonly subscriptions: Unsubscribe[] = [];
  private readonly connected = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking = false;

  constructor(
    private readonly repository: SqliteToolScanRepository,
    private readonly services: ScanServices,
    private readonly jobs: JobEngine,
    private readonly bus: DomainEventBus,
  ) {}

  start() {
    this.jobs.register('tools.scan-server', z.object({ serverId: z.string() }), ({ serverId }) =>
      this.run(serverId),
    );
    this.subscriptions.push(
      this.bus.subscribe('toolbox.abs.connection.changed', async (event) => {
        if (event.connectionKind !== 'admin' || !event.connected) return;
        const reason = this.connected.has(event.serverId)
          ? scanReasons.reconnect
          : scanReasons.startup;
        this.connected.add(event.serverId);
        await this.request(event.serverId, reason);
      }),
    );
    this.timer = setInterval(() => {
      void this.tick().catch(() => undefined);
    }, 60_000);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const unsubscribe of this.subscriptions.splice(0)) unsubscribe();
  }

  private async request(serverId: string, reason: number) {
    await this.repository.request(serverId, reason);
    await this.enqueue(serverId);
  }

  private enqueue(serverId: string) {
    return this.jobs.enqueue(
      'tools.scan-server',
      { serverId },
      { dedupeKey: `tools-scan:${serverId}`, expediteExisting: true },
    );
  }

  async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const pending = new Set(
        (await this.repository.pending()).map((request) => request.server_id),
      );
      const due = new Set(
        (await this.repository.targets())
          .filter((target) => scanIsDue(target, Date.now()))
          .map((target) => target.serverId),
      );
      for (const serverId of due)
        if (!pending.has(serverId)) {
          await this.repository.request(serverId, scanReasons.interval);
          pending.add(serverId);
        }
      for (const serverId of pending) await this.enqueue(serverId);
    } finally {
      this.ticking = false;
    }
  }

  async run(serverId: string) {
    while (true) {
      const request = (await this.repository.pending()).find(
        (entry) => entry.server_id === serverId,
      );
      if (!request) return;
      if (!this.services.isConnected(serverId))
        throw new DeferJobError(new Date(Date.now() + 15_000));
      const startedAt = new Date().toISOString();
      const targets = (await this.repository.targets(serverId)).filter((target) => {
        if (target.scanMode === 'manual') return false;
        const requested = (reason: number) =>
          target.requestVersion < (request.reasonVersions[String(reason)] ?? 0);
        return (
          (requested(scanReasons.startup) && !!(request.reasons & scanReasons.startup)) ||
          (requested(scanReasons.reconnect) &&
            !!(request.reasons & scanReasons.reconnect) &&
            target.scanMode === 'on-reconnect') ||
          (!!(request.reasons & scanReasons.interval) && scanIsDue(target, Date.parse(startedAt)))
        );
      });
      const failures: Error[] = [];
      let deferred: DeferJobError | undefined;
      await withAbsScanCache(async () => {
        for (const kind of ['conversion', 'smart-list', 'library-watch'] as const) {
          const group = targets.filter((target) => target.kind === kind);
          if (!group.length) continue;
          try {
            const ids = group.map((target) => target.id);
            if (kind === 'conversion') await this.services.conversions(serverId, ids);
            if (kind === 'smart-list')
              await this.services.smartLists(
                serverId,
                ids,
                request.reasons & scanReasons.startup
                  ? 'startup'
                  : request.reasons & scanReasons.reconnect
                    ? 'socket-reconnect'
                    : 'interval',
              );
            if (kind === 'library-watch') await this.services.libraryWatch(ids);
            for (const target of group)
              await this.repository.completed(target, request.version, startedAt);
          } catch (error) {
            if (error instanceof DeferJobError) deferred = error;
            else
              failures.push(
                new Error(`${kind}: ${error instanceof Error ? error.message : String(error)}`),
              );
          }
        }
      });
      if (failures.length)
        throw new AggregateError(
          failures,
          `Tool scan failed: ${failures.map((error) => error.message).join('; ')}`,
        );
      if (deferred) throw deferred;
      await this.repository.acknowledge(serverId, request.version);
    }
  }
}
