import { z } from 'zod';
import { DeferJobError } from '@abs-toolbox/automation/jobs';
import type { DomainEventBus, Unsubscribe } from '@abs-toolbox/automation/events';
import type { JobEngine } from '@abs-toolbox/automation/jobs';
import type { SqliteServerRepository } from '@abs-toolbox/database';
import type { AbsServerService } from '../abs/server-service.js';
import type { ConverterService } from '../converter/service.js';
import type { ReconciliationPayload } from './types.js';

const payloadSchema = z.object({ serverId: z.string().min(1) });

export class ReconciliationService {
  private readonly generations = new Map<string, number>();
  private readonly subscriptions: Unsubscribe[] = [];

  constructor(
    private readonly repository: SqliteServerRepository,
    private readonly connections: AbsServerService,
    private readonly converter: ConverterService,
    private readonly jobs: JobEngine,
    private readonly bus: DomainEventBus,
  ) {}

  start(): void {
    this.jobs.register('system.reconcile', payloadSchema, (payload) => this.reconcile(payload));

    this.subscriptions.push(
      this.bus.subscribe('toolbox.abs.connection.changed', async (event) => {
        if (event.connectionKind !== 'admin') {
          return;
        }

        if (!event.connected) {
          this.generations.set(event.serverId, (this.generations.get(event.serverId) ?? 0) + 1);
          await this.repository.setReconciliationRequired(event.serverId, true);
          return;
        }

        await this.repository.setReconciliationRequired(event.serverId, true);
        await this.jobs.enqueue(
          'system.reconcile',
          { serverId: event.serverId },
          {
            dedupeKey: `system-reconcile:${event.serverId}`,
            expediteExisting: true,
          },
        );
      }),
    );
  }

  stop(): void {
    for (const unsubscribe of this.subscriptions.splice(0)) {
      unsubscribe();
    }
  }

  private async reconcile({ serverId }: ReconciliationPayload): Promise<void> {
    while (true) {
      if (!this.connections.isConnected(serverId)) {
        throw new DeferJobError(new Date(Date.now() + 15_000));
      }

      const generation = this.generations.get(serverId) ?? 0;
      await this.converter.reconcileServer(serverId);

      if (!this.connections.isConnected(serverId)) {
        throw new DeferJobError(new Date(Date.now() + 15_000));
      }
      if ((this.generations.get(serverId) ?? 0) !== generation) {
        continue;
      }

      await this.repository.setReconciliationRequired(serverId, false);

      if ((this.generations.get(serverId) ?? 0) === generation) {
        return;
      }
      await this.repository.setReconciliationRequired(serverId, true);
    }
  }
}
