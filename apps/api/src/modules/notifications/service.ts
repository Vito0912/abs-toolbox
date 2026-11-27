import { notificationContext, notificationEvent } from '@abs-toolbox/contracts/notifications';
import { notificationIdentities } from './deduplication.js';
import { z } from 'zod';
import { normalizeLibraryItem } from '@abs-toolbox/abs/normalization';
import type { DomainEvent } from '@abs-toolbox/contracts/domain';
import type { DomainEventBus, Unsubscribe } from '@abs-toolbox/automation/events';
import { PermanentJobError } from '@abs-toolbox/automation/jobs';
import type { JobEngine } from '@abs-toolbox/automation/jobs';
import {
  discordProvider,
  ntfyProvider,
  notificationMatches,
  renderNotification,
  NotificationDeliveryError,
  type RenderedNotification,
} from '@abs-toolbox/automation/notifications';
import type {
  EncryptedSecretRepository,
  SqliteAbsUserRepository,
  SqliteNotificationRepository,
  SqliteServerRepository,
  SqliteSmartListRepository,
} from '@abs-toolbox/database';
import type { AbsServerService } from '../abs/server-service.js';
import type { ToolboxMetrics } from '@abs-toolbox/automation/observability';
import type { NotificationMediaContext } from './types.js';

const deliveryJobSchema = z.object({
  message: z.object({ title: z.string(), body: z.string() }).optional(),
  deliveryId: z.string(),
  channelId: z.string(),
  templateId: z.string(),
  context: z.record(z.string(), z.unknown()),
});

export class NotificationService {
  private readonly subscriptions: Unsubscribe[] = [];

  constructor(
    private readonly repository: SqliteNotificationRepository,
    private readonly servers: SqliteServerRepository,
    private readonly users: SqliteAbsUserRepository,
    private readonly smartLists: SqliteSmartListRepository,
    private readonly abs: AbsServerService,
    private readonly secrets: EncryptedSecretRepository | null,
    private readonly jobs: JobEngine,
    private readonly bus: DomainEventBus,
    private readonly metrics: ToolboxMetrics,
  ) {}

  start(): void {
    this.jobs.register('notification.deliver', deliveryJobSchema, async (payload, job) => {
      await this.deliver(payload, job.attempt);
    });

    this.listen('abs.socket.event');
    this.listen('abs.library.item.added');
    this.listen('abs.user.media.finished');
    this.listen('abs.user.playback.started');
    this.listen('toolbox.smart-list.reconciled');
    this.listen('toolbox.abs.connection.changed');
    this.listen('toolbox.conversion.succeeded');
    this.listen('toolbox.conversion.failed');
  }

  stop(): void {
    for (const unsubscribe of this.subscriptions.splice(0)) {
      unsubscribe();
    }
  }

  private listen<TType extends DomainEvent['type']>(type: TType): void {
    this.subscriptions.push(this.bus.subscribe(type, async (event) => this.handleEvent(event)));
  }

  private async handleEvent(event: DomainEvent): Promise<void> {
    const eventType =
      event.type === 'abs.socket.event' ? `abs.socket.${event.eventName}` : event.type;
    const rules = (await this.repository.rules(eventType)).filter(
      (rule) => rule.enabled && rule.serverId === event.serverId,
    );
    if (rules.length === 0) {
      return;
    }

    const context = await this.context(event);
    const media = z.object({ libraryId: z.string() }).safeParse(context.media);
    const values: Record<string, unknown> = {
      userId: 'userId' in event ? event.userId : null,
      libraryId: media.success
        ? media.data.libraryId
        : (z.object({ libraryId: z.string() }).safeParse(context.smartList).data?.libraryId ??
          null),
    };

    for (const field of notificationEvent(eventType)?.filters ?? []) {
      if (field === 'userId' && event.type === 'abs.socket.event')
        values[field] = z.object({ id: z.string() }).safeParse(context.user).data?.id ?? null;
      else if (field === 'libraryId' && event.type === 'abs.socket.event')
        values[field] = z.object({ id: z.string() }).safeParse(context.library).data?.id ?? null;
      else if (!['userId', 'libraryId'].includes(field))
        values[field] = field
          .split('.')
          .reduce<unknown>(
            (value, key) =>
              value && typeof value === 'object' && key in value ? Reflect.get(value, key) : null,
            context,
          );
    }

    const templates = new Map(
      (await this.repository.templates()).map((template) => [template.id, template]),
    );
    for (const rule of rules) {
      if (!notificationMatches(rule.condition, values)) {
        continue;
      }

      for (const action of await this.repository.actions(rule.id)) {
        const template = templates.get(action.templateId);
        if (!template || template.eventType !== eventType) continue;
        let message: RenderedNotification | undefined;
        try {
          message = await renderNotification(template.title, template.body, context);
        } catch {}
        if (
          await this.repository.enqueueDelivery(
            rule.id,
            action,
            context,
            message,
            notificationIdentities(
              event,
              message ?? { title: template.title, body: template.body },
            ),
          )
        )
          this.jobs.wake();
      }
    }
  }

  private async context(event: DomainEvent): Promise<Record<string, unknown>> {
    const server = await this.servers.get(event.serverId);
    if (event.type === 'abs.socket.event') {
      const payload = z.record(z.string(), z.unknown()).safeParse(event.payload).data ?? {};
      const data = z.record(z.string(), z.unknown()).safeParse(payload.data).data ?? {};
      const session = z.record(z.string(), z.unknown()).safeParse(payload.session).data ?? {};
      const libraryItem =
        z.record(z.string(), z.unknown()).safeParse(payload.libraryItem).data ?? {};
      const libraryId =
        typeof payload.libraryId === 'string'
          ? payload.libraryId
          : typeof data.libraryId === 'string'
            ? data.libraryId
            : typeof session.libraryId === 'string'
              ? session.libraryId
              : typeof libraryItem.libraryId === 'string'
                ? libraryItem.libraryId
                : ['library_added', 'library_updated', 'library_removed'].includes(
                      event.eventName,
                    ) && typeof payload.id === 'string'
                  ? payload.id
                  : null;
      const userId =
        typeof payload.userId === 'string'
          ? payload.userId
          : typeof data.userId === 'string'
            ? data.userId
            : [
                  'user_added',
                  'user_updated',
                  'user_removed',
                  'user_online',
                  'user_offline',
                  'user_stream_update',
                ].includes(event.eventName) && typeof payload.id === 'string'
              ? payload.id
              : event.eventName === 'user_session_closed'
                ? event.socketUserId
                : null;
      return notificationContext(`abs.socket.${event.eventName}`, {
        event: {
          type: `abs.socket.${event.eventName}`,
          name: event.eventName,
          serverId: event.serverId,
          occurredAt: event.occurredAt,
          connectionKind: event.connectionKind,
          socketUserId: event.socketUserId,
          validation: event.validation,
        },
        server: { id: event.serverId, name: server?.name ?? event.serverId },
        payload: event.payload,
        payloadJson: JSON.stringify(event.payload ?? null, null, 2),
        library: { id: libraryId },
        user: { id: userId },
      });
    }
    const userId = 'userId' in event ? event.userId : null;
    const user = userId
      ? (await this.users.users(event.serverId)).find((entry) => entry.userId === userId)
      : null;
    let media: NotificationMediaContext | null = null;
    const smartList =
      event.type === 'toolbox.smart-list.reconciled'
        ? await this.smartLists.get(event.smartListId)
        : null;

    if ('item' in event) {
      media = {
        title: event.item.title,
        author: event.item.authors[0] ?? null,
        duration: null,
        libraryId: event.item.libraryId,
        library: { name: null },
      };
    } else if ('itemId' in event && event.itemId) {
      media = {
        title: 'itemTitle' in event ? (event.itemTitle ?? 'Audiobook') : 'Audiobook',
        author: null,
        duration:
          event.type === 'abs.user.media.finished' || event.type === 'abs.user.playback.started'
            ? event.duration
            : null,
        libraryId: null,
        library: { name: null },
      };

      try {
        const item = await (
          await this.abs.adminRestClient(event.serverId)
        ).libraryItem(event.itemId);
        const normalized = normalizeLibraryItem(item);

        if (normalized) {
          media = {
            title: normalized.title,
            author: normalized.authors[0] ?? null,
            duration:
              event.type === 'abs.user.media.finished' || event.type === 'abs.user.playback.started'
                ? event.duration
                : null,
            libraryId: normalized.libraryId,
            library: { name: null },
          };
        }
      } catch {}
    }

    if (media?.libraryId) {
      try {
        const libraries = await (await this.abs.adminRestClient(event.serverId)).libraries();
        media.library.name =
          libraries.libraries.find((library) => library.id === media?.libraryId)?.name ?? null;
      } catch {}
    }

    return notificationContext(event.type, {
      event,
      server: { id: event.serverId, name: server?.name ?? event.serverId },
      user: {
        id: userId,
        username:
          user?.username ?? (event.type === 'abs.user.playback.started' ? event.username : null),
      },
      media,
      smartList:
        event.type === 'toolbox.smart-list.reconciled'
          ? {
              id: event.smartListId,
              libraryId: smartList?.target.libraryId ?? null,
              name: smartList?.name ?? 'Smart Collection',
              addedCount: event.addedCount,
              removedCount: event.removedCount,
              memberCount: event.memberCount,
            }
          : null,
      conversion:
        event.type === 'toolbox.conversion.succeeded'
          ? { source: event.source, target: event.target }
          : event.type === 'toolbox.conversion.failed'
            ? { error: event.error }
            : null,
      session:
        event.type === 'abs.user.media.finished' || event.type === 'abs.user.playback.started'
          ? { id: event.sessionId, device: event.deviceDescription }
          : null,
    });
  }

  private async deliver(
    payload: z.infer<typeof deliveryJobSchema>,
    attempt: number,
  ): Promise<void> {
    if (!(await this.repository.beginDelivery(payload.deliveryId))) return;
    const started = performance.now();
    const channel = (await this.repository.channels()).find(
      (entry) => entry.id === payload.channelId,
    );
    const template = (await this.repository.templates()).find(
      (entry) => entry.id === payload.templateId,
    );

    if (
      !channel?.enabled ||
      !template ||
      template.eventType !==
        z.object({ type: z.string() }).safeParse(payload.context.event).data?.type
    ) {
      await this.repository.updateDelivery(
        payload.deliveryId,
        'failed',
        attempt,
        null,
        'Channel or template unavailable',
      );
      this.metrics.notifications.inc({
        provider: channel?.provider ?? 'unknown',
        status: 'failed',
      });
      this.metrics.notificationDuration.observe(
        { provider: channel?.provider ?? 'unknown', status: 'failed' },
        (performance.now() - started) / 1000,
      );
      throw new PermanentJobError('Channel or template unavailable');
    }

    try {
      const message =
        payload.message ??
        (await renderNotification(template.title, template.body, payload.context));
      const secret =
        channel.secretId && this.secrets ? await this.secrets.get(channel.secretId) : null;
      const result =
        channel.provider === 'discord'
          ? await discordProvider.send({}, secret, message)
          : await ntfyProvider.send(
              z.object({ baseUrl: z.string().url(), topic: z.string() }).parse(channel.config),
              secret,
              message,
            );

      await this.repository.updateDelivery(
        payload.deliveryId,
        'sent',
        attempt,
        result.status,
        null,
      );
      this.metrics.notifications.inc({ provider: channel.provider, status: 'sent' });
      this.metrics.notificationDuration.observe(
        { provider: channel.provider, status: 'sent' },
        (performance.now() - started) / 1000,
      );
    } catch (error) {
      const status = error instanceof NotificationDeliveryError ? error.status : null;
      const message = error instanceof Error ? error.message : String(error);
      await this.repository.updateDelivery(payload.deliveryId, 'failed', attempt, status, message);
      this.metrics.notifications.inc({ provider: channel.provider, status: 'failed' });
      this.metrics.notificationDuration.observe(
        { provider: channel.provider, status: 'failed' },
        (performance.now() - started) / 1000,
      );

      if (error instanceof NotificationDeliveryError && !error.retryable) {
        throw new PermanentJobError(message);
      }

      throw error;
    }
  }
}
