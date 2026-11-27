import type { RuleNode } from '../rules/types.js';

export interface NotificationPredicate {
  field: string;
  operator: 'is' | 'is-not' | 'contains' | 'not-contains' | 'starts-with' | 'ends-with';
  caseSensitive?: boolean | undefined;
  value: string;
}

export interface NotificationRule {
  id: string;
  name: string;
  eventType: string;
  serverId: string;
  condition: RuleNode<NotificationPredicate>;
  enabled: boolean;
}

export interface NotificationChannel {
  id: string;
  name: string;
  provider: 'ntfy' | 'discord';
  config: { baseUrl: string; topic: string } | Record<string, never>;
  secretId: string | null;
  enabled: boolean;
}

export interface NotificationTemplate {
  eventType: string;
  id: string;
  name: string;
  title: string;
  body: string;
}
export interface NotificationAction {
  id: string;
  ruleId: string;
  position: number;
  channelId: string;
  templateId: string;
}
export interface RenderedNotification {
  title: string;
  body: string;
}
export interface DeliveryResult {
  status: number;
  responseText: string;
}
export interface NotificationProvider<TConfig> {
  type: string;
  send(
    config: TConfig,
    secret: string | null,
    message: RenderedNotification,
  ): Promise<DeliveryResult>;
}
