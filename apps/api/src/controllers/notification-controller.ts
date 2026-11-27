import { notificationEventTypeSchema } from '@abs-toolbox/contracts/notifications';
import {
  validateNotificationCondition,
  previewNotification,
  discordProvider,
  ntfyProvider,
  ntfyConfigSchema,
  validateNotificationTemplate,
} from '@abs-toolbox/automation/notifications';
import type {
  EncryptedSecretRepository,
  SqliteNotificationRepository,
} from '@abs-toolbox/database';
import type {
  NotificationActionInput,
  NotificationAutomationInput,
  NotificationChannelInput,
  NotificationChannelUpdate,
  NotificationRuleInput,
  NotificationTemplateInput,
} from './types.js';

export class NotificationController {
  constructor(
    private readonly repository: SqliteNotificationRepository,
    private readonly secrets: EncryptedSecretRepository | null,
  ) {}

  deleteRule(id: string) {
    return this.repository.deleteRule(id);
  }
  deleteTemplate(id: string) {
    return this.repository.deleteTemplate(id);
  }
  async deleteChannel(id: string) {
    const channel = (await this.repository.channels()).find((channel) => channel.id === id);
    const deleted = await this.repository.deleteChannel(id);
    if (deleted && channel?.secretId && this.secrets) await this.secrets.delete(channel.secretId);
    return deleted;
  }

  async channels() {
    return (await this.repository.channels()).map((channel) => this.channelResponse(channel));
  }

  async createChannel(input: NotificationChannelInput) {
    if (!this.secrets) {
      throw new Error('APP_MASTER_KEY is required to store notification secrets');
    }

    if (input.provider === 'discord') {
      this.validateDiscordWebhook(input.webhookUrl);
    }

    const secret = input.provider === 'discord' ? input.webhookUrl : input.token;
    const secretId = secret ? await this.secrets.save(secret) : null;
    const config = input.provider === 'ntfy' ? { baseUrl: input.baseUrl, topic: input.topic } : {};

    try {
      const channel = await this.repository.saveChannel({
        name: input.name,
        provider: input.provider,
        config,
        secretId,
        enabled: true,
      });

      return this.channelResponse(channel);
    } catch (error) {
      if (secretId) {
        await this.secrets.delete(secretId);
      }
      throw error;
    }
  }

  async updateChannel(id: string, input: NotificationChannelUpdate) {
    if (!this.secrets) {
      throw new Error('APP_MASTER_KEY is required to manage notification secrets');
    }

    const existing = (await this.repository.channels()).find((channel) => channel.id === id);
    if (!existing) {
      return null;
    }
    if (existing.provider !== input.provider) {
      throw new Error('A channel provider cannot be changed after creation');
    }

    const replacement = input.provider === 'discord' ? input.webhookUrl : input.token;
    if (input.provider === 'discord' && replacement) {
      this.validateDiscordWebhook(replacement);
    }

    let secretId = existing.secretId;
    if (replacement) {
      secretId = await this.secrets.save(replacement);
    } else if (input.provider === 'ntfy' && input.removeSecret) {
      secretId = null;
    }
    if (input.provider === 'discord' && !secretId) {
      throw new Error('Discord webhook URL is required');
    }

    const config = input.provider === 'ntfy' ? { baseUrl: input.baseUrl, topic: input.topic } : {};

    let updated;
    try {
      updated = await this.repository.updateChannel(id, {
        name: input.name,
        provider: input.provider,
        config,
        secretId,
        enabled: existing.enabled,
      });
    } catch (error) {
      if (secretId && secretId !== existing.secretId) {
        await this.secrets.delete(secretId);
      }
      throw error;
    }

    if (!updated) {
      if (secretId && secretId !== existing.secretId) {
        await this.secrets.delete(secretId);
      }
      return null;
    }
    if (existing.secretId && existing.secretId !== secretId) {
      await this.secrets.delete(existing.secretId);
    }

    return this.channelResponse(updated);
  }

  async testChannel(id: string): Promise<boolean | null> {
    const channel = (await this.repository.channels()).find((item) => item.id === id);
    if (!channel) {
      return null;
    }

    const secret =
      channel.secretId && this.secrets ? await this.secrets.get(channel.secretId) : null;
    const message = {
      title: 'Audiobookshelf Toolbox test',
      body: 'This channel is ready to receive notifications.',
    };

    if (channel.provider === 'discord') {
      await discordProvider.send({}, secret, message);
    } else {
      await ntfyProvider.send(ntfyConfigSchema.parse(channel.config), secret, message);
    }

    return true;
  }

  templates() {
    return this.repository.templates();
  }
  async createTemplate(input: NotificationTemplateInput) {
    await validateNotificationTemplate(input.title, input.body, input.eventType);
    return this.repository.saveTemplate(input);
  }
  async updateTemplate(id: string, input: NotificationTemplateInput) {
    await validateNotificationTemplate(input.title, input.body, input.eventType);
    const actions = await this.repository.templateRuleEvents(id);
    if (actions.some((eventType) => eventType !== input.eventType))
      throw new Error(
        'This template is used by a rule for another event. Create a separate template or change that rule first.',
      );
    return this.repository.updateTemplate(id, input);
  }
  rules() {
    return this.repository.rules();
  }

  async createRule(input: NotificationRuleInput) {
    await this.validateScope(input);
    return this.repository.saveRule({
      ...input,
      condition: validateNotificationCondition(input.condition, input.eventType),
    });
  }

  async setRuleEnabled(id: string, enabled: boolean) {
    if (enabled) {
      const rule = (await this.repository.rules()).find((rule) => rule.id === id);
      if (!rule) return null;
      await this.validateScope({
        ...rule,
        serverId: rule.serverId,
        eventType: notificationEventTypeSchema.parse(rule.eventType),
      });
      for (const action of await this.repository.actions(id))
        await this.validateAction(rule.eventType, action.channelId, action.templateId);
    }
    return this.repository.setRuleEnabled(id, enabled);
  }

  async createAutomation(input: NotificationAutomationInput) {
    await this.validateScope(input);
    await this.validateAction(input.eventType, input.channelId, input.templateId);
    return this.repository.createAutomation({
      ...input,
      condition: validateNotificationCondition(input.condition, input.eventType),
    });
  }

  async updateAutomation(id: string, input: NotificationAutomationInput) {
    await this.validateScope(input);
    await this.validateAction(input.eventType, input.channelId, input.templateId);
    return this.repository.updateAutomation(id, {
      ...input,
      condition: validateNotificationCondition(input.condition, input.eventType),
    });
  }

  actions(ruleId: string) {
    return this.repository.actions(ruleId);
  }
  async createAction(input: NotificationActionInput) {
    const rule = (await this.repository.rules()).find((rule) => rule.id === input.ruleId);
    if (!rule) throw new Error('Rule not found');
    await this.validateAction(rule.eventType, input.channelId, input.templateId);
    return this.repository.saveAction(input);
  }

  preview(title: string, body: string, eventType: string, context: Record<string, unknown>) {
    return previewNotification(title, body, eventType, context);
  }

  async deliveries() {
    const rows = await this.repository.deliveries();

    return rows.map((row) => ({
      id: row.id ?? '',
      ruleId: row.rule_id,
      channelId: row.channel_id,
      eventId: row.event_id,
      status: row.status,
      attempt: row.attempt,
      responseCode: row.response_code,
      error: row.error,
      createdAt: row.created_at,
      sentAt: row.sent_at,
    }));
  }

  private async validateScope(input: NotificationRuleInput) {
    if (!(await this.repository.serverExists(input.serverId)))
      throw new Error('Select an available server');
    validateNotificationCondition(input.condition, input.eventType);
  }
  private async validateAction(eventType: string, channelId: string, templateId: string) {
    const template = (await this.repository.templates()).find(
      (template) => template.id === templateId,
    );
    if (!template) throw new Error('Template not found');
    if (template.eventType !== eventType)
      throw new Error('Choose a template for the selected event');
    await validateNotificationTemplate(template.title, template.body, eventType);
    if (!(await this.repository.channels()).some((channel) => channel.id === channelId))
      throw new Error('Channel not found');
  }

  private channelResponse(
    channel: Awaited<ReturnType<SqliteNotificationRepository['channels']>>[number],
  ) {
    return {
      id: channel.id,
      name: channel.name,
      provider: channel.provider,
      enabled: channel.enabled,
      secretConfigured: channel.secretId !== null,
      baseUrl: 'baseUrl' in channel.config ? channel.config.baseUrl : null,
      topic: 'topic' in channel.config ? channel.config.topic : null,
    };
  }

  private validateDiscordWebhook(value: string): void {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !['discord.com', 'discordapp.com'].includes(url.hostname)) {
      throw new Error('Discord webhook must use an HTTPS discord.com URL');
    }
  }
}
