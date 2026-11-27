import type { DomainEventBus } from '@abs-toolbox/automation/events';
import { normalizeAbsEvent } from '@abs-toolbox/abs/connector';
import type { AbsEventEnvelope } from '@abs-toolbox/contracts/abs-ws';
import type { SqliteAbsEventRepository } from '@abs-toolbox/database';
import type { ToolboxMetrics } from '@abs-toolbox/automation/observability';
import type { ToolboxClientEvents, ToolboxServerEvents } from '@abs-toolbox/contracts/realtime';
import type { FastifyBaseLogger } from 'fastify';
import type { Server as SocketIoServer } from 'socket.io';
import { redactAbsEventPayload } from './event-redaction.js';

export class AbsEventRecorder {
  constructor(
    private readonly repository: SqliteAbsEventRepository,
    private readonly io: SocketIoServer<ToolboxClientEvents, ToolboxServerEvents>,
    private readonly metrics: ToolboxMetrics,
    private readonly logger: FastifyBaseLogger,
    private readonly bus: DomainEventBus,
  ) {}

  async record(envelope: AbsEventEnvelope): Promise<void> {
    const payload = redactAbsEventPayload(envelope.payload);
    const domainEvent = normalizeAbsEvent(envelope);
    const receivedAt = envelope.receivedAt.toISOString();

    await this.repository.record({
      id: envelope.id,
      serverId: envelope.serverId,
      connectionKind: envelope.connection.kind,
      userId: envelope.connection.userId,
      eventName: envelope.eventName,
      audience: envelope.audience,
      validation: envelope.validation,
      payload,
      domainEvent,
      receivedAt,
    });

    const metricEvent = envelope.validation === 'unknown' ? 'unknown' : envelope.eventName;
    this.metrics.absEvents.inc({ event: metricEvent, validation: envelope.validation });
    if (envelope.validation === 'invalid') {
      this.metrics.validationFailures.inc();
    } else if (envelope.validation === 'unknown') {
      this.metrics.unknownEvents.inc();
    }

    this.io.to(`events:${envelope.serverId}`).emit('event.raw', {
      id: envelope.id,
      serverId: envelope.serverId,
      connectionKind: envelope.connection.kind,
      userId: envelope.connection.userId,
      eventName: envelope.eventName,
      audience: envelope.audience,
      validation: envelope.validation,
      payload,
      domainEvent,
      receivedAt,
    });

    await this.bus.publish({
      type: 'abs.socket.event',
      serverId: envelope.serverId,
      eventName: envelope.eventName,
      connectionKind: envelope.connection.kind,
      socketUserId: envelope.connection.userId,
      payload,
      validation: envelope.validation,
      occurredAt: receivedAt,
    });

    if (envelope.validation !== 'valid') {
      this.logger.warn(
        { serverId: envelope.serverId, eventName: envelope.eventName, issues: envelope.issues },
        'ABS event was not accepted',
      );
    }
  }
}
