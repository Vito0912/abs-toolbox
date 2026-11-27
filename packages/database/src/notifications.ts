import { createHash, randomUUID } from 'node:crypto';
import { SqliteJobRepository } from './repositories.js';
import type { Kysely } from 'kysely';
import type { DB } from './db.generated.js';
import {
  notificationConditionSchema,
  ntfyConfigSchema,
  discordConfigSchema,
} from '@abs-toolbox/automation/notifications';
import type {
  NotificationAction,
  NotificationChannel,
  NotificationRule,
  NotificationTemplate,
  RenderedNotification,
} from '@abs-toolbox/automation/notifications';

export class SqliteNotificationRepository {
  constructor(private readonly db: Kysely<DB>) {}

  async serverExists(id: string): Promise<boolean> {
    return !!(await this.db
      .selectFrom('abs_servers')
      .select('id')
      .where('id', '=', id)
      .executeTakeFirst());
  }
  async templateRuleEvents(id: string): Promise<string[]> {
    const rules = await this.db
      .selectFrom('automation_actions')
      .innerJoin('automation_rules', 'automation_rules.id', 'automation_actions.rule_id')
      .select('automation_rules.event_type')
      .where('automation_actions.template_id', '=', id)
      .execute();
    return rules.map((rule) => rule.event_type);
  }

  async deleteRule(id: string): Promise<boolean> {
    return this.db.transaction().execute(async (db) => {
      const pending = await db
        .selectFrom('notification_deliveries')
        .select('id')
        .where('rule_id', '=', id)
        .where('status', 'in', ['queued', 'sending'])
        .executeTakeFirst();
      if (pending)
        throw new Error('Wait until pending deliveries finish before deleting this rule.');
      await db.deleteFrom('notification_deliveries').where('rule_id', '=', id).execute();
      const deleted = await db
        .deleteFrom('automation_rules')
        .where('id', '=', id)
        .executeTakeFirst();
      return deleted.numDeletedRows > 0n;
    });
  }

  async deleteTemplate(id: string): Promise<boolean> {
    return this.db.transaction().execute(async (db) => {
      const action = await db
        .selectFrom('automation_actions')
        .select('id')
        .where('template_id', '=', id)
        .executeTakeFirst();
      if (action)
        throw new Error(
          'This template is used by a notification rule. Change or delete that rule first.',
        );
      const deleted = await db
        .deleteFrom('notification_templates')
        .where('id', '=', id)
        .executeTakeFirst();
      return deleted.numDeletedRows > 0n;
    });
  }

  async deleteChannel(id: string): Promise<boolean> {
    return this.db.transaction().execute(async (db) => {
      const action = await db
        .selectFrom('automation_actions')
        .select('id')
        .where('channel_id', '=', id)
        .executeTakeFirst();
      if (action)
        throw new Error(
          'This channel is used by a notification rule. Change or delete that rule first.',
        );
      const pending = await db
        .selectFrom('notification_deliveries')
        .select('id')
        .where('channel_id', '=', id)
        .where('status', 'in', ['queued', 'sending'])
        .executeTakeFirst();
      if (pending)
        throw new Error('Wait until pending deliveries finish before deleting this channel.');
      await db.deleteFrom('notification_deliveries').where('channel_id', '=', id).execute();
      const deleted = await db
        .deleteFrom('notification_channels')
        .where('id', '=', id)
        .executeTakeFirst();
      return deleted.numDeletedRows > 0n;
    });
  }

  async beginDelivery(id: string): Promise<boolean> {
    const result = await this.db
      .updateTable('notification_deliveries')
      .set({ status: 'sending' })
      .where('id', '=', id)
      .where('status', 'in', ['queued', 'failed', 'sending'])
      .executeTakeFirst();
    return result.numUpdatedRows > 0n;
  }

  async hasDelivery(id: string): Promise<boolean> {
    return !!(await this.db
      .selectFrom('notification_deliveries')
      .select('id')
      .where('id', '=', id)
      .executeTakeFirst());
  }

  async channels(): Promise<NotificationChannel[]> {
    const rows = await this.db
      .selectFrom('notification_channels')
      .selectAll()
      .orderBy('name')
      .execute();
    return rows.map((row) => {
      const config: unknown = JSON.parse(row.config_json);
      if (row.provider === 'discord') {
        return {
          id: row.id ?? '',
          name: row.name,
          provider: 'discord' as const,
          config: discordConfigSchema.parse(config),
          secretId: row.secret_id,
          enabled: row.enabled === 1,
        };
      }

      return {
        id: row.id ?? '',
        name: row.name,
        provider: 'ntfy' as const,
        config: ntfyConfigSchema.parse(config),
        secretId: row.secret_id,
        enabled: row.enabled === 1,
      };
    });
  }

  async saveChannel(input: Omit<NotificationChannel, 'id'>): Promise<NotificationChannel> {
    const channel = { ...input, id: randomUUID() };
    const now = new Date().toISOString();
    await this.db
      .insertInto('notification_channels')
      .values({
        id: channel.id,
        name: channel.name,
        provider: channel.provider,
        config_json: JSON.stringify(channel.config),
        secret_id: channel.secretId,
        enabled: channel.enabled ? 1 : 0,
        created_at: now,
        updated_at: now,
      })
      .execute();
    return channel;
  }

  async updateChannel(
    id: string,
    input: Omit<NotificationChannel, 'id'>,
  ): Promise<NotificationChannel | null> {
    const result = await this.db
      .updateTable('notification_channels')
      .set({
        name: input.name,
        provider: input.provider,
        config_json: JSON.stringify(input.config),
        secret_id: input.secretId,
        enabled: input.enabled ? 1 : 0,
        updated_at: new Date().toISOString(),
      })
      .where('id', '=', id)
      .executeTakeFirst();

    return Number(result.numUpdatedRows) > 0 ? { id, ...input } : null;
  }

  async templates(): Promise<NotificationTemplate[]> {
    const rows = await this.db
      .selectFrom('notification_templates')
      .selectAll()
      .orderBy('name')
      .execute();
    return rows.map((row) => ({
      id: row.id ?? '',
      name: row.name,
      eventType: row.event_type,
      title: row.title_liquid,
      body: row.body_liquid,
    }));
  }

  async saveTemplate(input: Omit<NotificationTemplate, 'id'>): Promise<NotificationTemplate> {
    const template = { ...input, id: randomUUID() };
    const now = new Date().toISOString();
    await this.db
      .insertInto('notification_templates')
      .values({
        id: template.id,
        name: template.name,
        event_type: template.eventType,
        title_liquid: template.title,
        body_liquid: template.body,
        created_at: now,
        updated_at: now,
      })
      .execute();
    return template;
  }

  async updateTemplate(
    id: string,
    input: Omit<NotificationTemplate, 'id'>,
  ): Promise<NotificationTemplate | null> {
    const result = await this.db
      .updateTable('notification_templates')
      .set({
        name: input.name,
        event_type: input.eventType,
        title_liquid: input.title,
        body_liquid: input.body,
        updated_at: new Date().toISOString(),
      })
      .where('id', '=', id)
      .executeTakeFirst();

    return Number(result.numUpdatedRows) > 0 ? { id, ...input } : null;
  }

  async rules(eventType?: string): Promise<NotificationRule[]> {
    let query = this.db.selectFrom('automation_rules').selectAll();
    if (eventType) {
      query = query.where('event_type', '=', eventType);
    }
    const rows = await query.orderBy('name').execute();
    return rows.map((row) => ({
      id: row.id ?? '',
      name: row.name,
      eventType: row.event_type,
      serverId: row.server_id,
      condition: notificationConditionSchema.parse(JSON.parse(row.condition_json) as unknown),
      enabled: row.enabled === 1,
    }));
  }

  async saveRule(input: Omit<NotificationRule, 'id'>): Promise<NotificationRule> {
    const rule = {
      ...input,
      id: randomUUID(),
      condition: notificationConditionSchema.parse(input.condition),
    };
    const now = new Date().toISOString();
    await this.db
      .insertInto('automation_rules')
      .values({
        id: rule.id,
        name: rule.name,
        event_type: rule.eventType,
        server_id: rule.serverId,
        condition_json: JSON.stringify(rule.condition),
        enabled: rule.enabled ? 1 : 0,
        created_at: now,
        updated_at: now,
      })
      .execute();
    return rule;
  }

  async setRuleEnabled(id: string, enabled: boolean): Promise<NotificationRule | null> {
    const result = await this.db
      .updateTable('automation_rules')
      .set({ enabled: enabled ? 1 : 0, updated_at: new Date().toISOString() })
      .where('id', '=', id)
      .executeTakeFirst();

    if (Number(result.numUpdatedRows) === 0) {
      return null;
    }

    return (await this.rules()).find((rule) => rule.id === id) ?? null;
  }

  async createAutomation(
    input: Omit<NotificationRule, 'id'> & { channelId: string; templateId: string },
  ): Promise<NotificationRule> {
    const rule: NotificationRule = {
      id: randomUUID(),
      name: input.name,
      eventType: input.eventType,
      serverId: input.serverId,
      condition: notificationConditionSchema.parse(input.condition),
      enabled: input.enabled,
    };
    const now = new Date().toISOString();

    await this.db.transaction().execute(async (trx) => {
      await trx
        .insertInto('automation_rules')
        .values({
          id: rule.id,
          name: rule.name,
          event_type: rule.eventType,
          server_id: rule.serverId,
          condition_json: JSON.stringify(rule.condition),
          enabled: rule.enabled ? 1 : 0,
          created_at: now,
          updated_at: now,
        })
        .execute();

      await trx
        .insertInto('automation_actions')
        .values({
          id: randomUUID(),
          rule_id: rule.id,
          position: 0,
          channel_id: input.channelId,
          template_id: input.templateId,
          config_json: '{}',
        })
        .execute();
    });

    return rule;
  }

  async updateAutomation(
    id: string,
    input: Omit<NotificationRule, 'id'> & { channelId: string; templateId: string },
  ): Promise<NotificationRule | null> {
    const condition = notificationConditionSchema.parse(input.condition);
    const now = new Date().toISOString();

    return this.db.transaction().execute(async (trx) => {
      const existing = await trx
        .selectFrom('automation_rules')
        .select('id')
        .where('id', '=', id)
        .executeTakeFirst();
      if (!existing) {
        return null;
      }

      await trx
        .updateTable('automation_rules')
        .set({
          name: input.name,
          event_type: input.eventType,
          server_id: input.serverId,
          condition_json: JSON.stringify(condition),
          enabled: input.enabled ? 1 : 0,
          updated_at: now,
        })
        .where('id', '=', id)
        .execute();

      const firstAction = await trx
        .selectFrom('automation_actions')
        .select('id')
        .where('rule_id', '=', id)
        .where('position', '=', 0)
        .executeTakeFirst();
      if (firstAction?.id) {
        await trx
          .updateTable('automation_actions')
          .set({ channel_id: input.channelId, template_id: input.templateId })
          .where('id', '=', firstAction.id)
          .execute();
      } else {
        await trx
          .insertInto('automation_actions')
          .values({
            id: randomUUID(),
            rule_id: id,
            position: 0,
            channel_id: input.channelId,
            template_id: input.templateId,
            config_json: '{}',
          })
          .execute();
      }

      return {
        id,
        name: input.name,
        eventType: input.eventType,
        serverId: input.serverId,
        condition,
        enabled: input.enabled,
      };
    });
  }

  async actions(ruleId: string): Promise<NotificationAction[]> {
    const rows = await this.db
      .selectFrom('automation_actions')
      .selectAll()
      .where('rule_id', '=', ruleId)
      .orderBy('position')
      .execute();
    return rows.map((row) => ({
      id: row.id ?? '',
      ruleId: row.rule_id,
      position: row.position,
      channelId: row.channel_id,
      templateId: row.template_id,
    }));
  }

  async saveAction(input: Omit<NotificationAction, 'id'>): Promise<NotificationAction> {
    const action = { ...input, id: randomUUID() };
    await this.db
      .insertInto('automation_actions')
      .values({
        id: action.id,
        rule_id: action.ruleId,
        position: action.position,
        channel_id: action.channelId,
        template_id: action.templateId,
        config_json: '{}',
      })
      .execute();
    return action;
  }

  async createDelivery(ruleId: string, channelId: string, eventId: string): Promise<string> {
    const id = randomUUID();
    await this.db
      .insertInto('notification_deliveries')
      .values({
        id,
        rule_id: ruleId,
        channel_id: channelId,
        event_id: eventId,
        status: 'queued',
        attempt: 0,
        response_code: null,
        error: null,
        created_at: new Date().toISOString(),
        sent_at: null,
      })
      .execute();
    return id;
  }

  async enqueueDelivery(
    ruleId: string,
    action: NotificationAction,
    context: Record<string, unknown>,
    message: RenderedNotification | undefined,
    identities: readonly { key: string; windowMs?: number; perAction?: boolean }[],
    now = new Date(),
  ): Promise<boolean> {
    return this.db.transaction().execute(async (db) => {
      const keys = identities.map((identity) => ({
        key: createHash('sha256')
          .update(
            JSON.stringify([
              action.channelId,
              identity.perAction ? ruleId : null,
              identity.perAction ? action.id : null,
              identity.key,
            ]),
          )
          .digest('hex'),
        expiresAt:
          identity.windowMs === undefined
            ? null
            : new Date(now.getTime() + identity.windowMs).toISOString(),
      }));
      for (const { key } of keys) {
        const previous = await db
          .selectFrom('notification_dedupe_keys')
          .select('expires_at')
          .where('key', '=', key)
          .executeTakeFirst();
        if (previous && (previous.expires_at === null || previous.expires_at > now.toISOString()))
          return false;
      }
      const deliveryId = await new SqliteNotificationRepository(db).createDelivery(
        ruleId,
        action.channelId,
        identities.find((identity) => identity.perAction)?.key ??
          identities[0]?.key ??
          randomUUID(),
      );
      for (const { key, expiresAt } of keys) {
        await db
          .insertInto('notification_dedupe_keys')
          .values({
            key,
            delivery_id: deliveryId,
            expires_at: expiresAt,
          })
          .onConflict((conflict) =>
            conflict.column('key').doUpdateSet({
              delivery_id: deliveryId,
              expires_at: expiresAt,
            }),
          )
          .execute();
      }
      await new SqliteJobRepository(db).enqueue(
        'notification.deliver',
        {
          deliveryId,
          channelId: action.channelId,
          templateId: action.templateId,
          context,
          message,
        },
        { dedupeKey: `notification-delivery:${deliveryId}` },
      );
      return true;
    });
  }

  async updateDelivery(
    id: string,
    status: string,
    attempt: number,
    responseCode: number | null,
    error: string | null,
  ): Promise<void> {
    await this.db
      .updateTable('notification_deliveries')
      .set({
        status,
        attempt,
        response_code: responseCode,
        error,
        sent_at: status === 'sent' ? new Date().toISOString() : null,
      })
      .where('id', '=', id)
      .execute();
  }

  async deliveries() {
    return this.db
      .selectFrom('notification_deliveries')
      .select([
        'id',
        'rule_id',
        'channel_id',
        'event_id',
        'status',
        'attempt',
        'response_code',
        'error',
        'created_at',
        'sent_at',
      ])
      .orderBy('created_at', 'desc')
      .limit(100)
      .execute();
  }
}
