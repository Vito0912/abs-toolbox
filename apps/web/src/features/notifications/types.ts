import type { z } from 'zod';
import type { RuleNode } from '@abs-toolbox/automation/rules';
import type { NotificationPredicate } from '@abs-toolbox/automation/notifications';
import type {
  notificationChannelSchema,
  notificationTemplateSchema,
  notificationRuleSchema,
  notificationDeliverySchema,
  serverResponseSchema,
} from '@abs-toolbox/contracts/api';

export type Channel = z.infer<typeof notificationChannelSchema>;
export type Template = z.infer<typeof notificationTemplateSchema>;
export type Rule = z.infer<typeof notificationRuleSchema>;
export type Delivery = z.infer<typeof notificationDeliverySchema>;
export type Server = z.infer<typeof serverResponseSchema>;
export type NotificationCondition = RuleNode<NotificationPredicate>;
export type ConditionPath = number[];

export interface ConditionOption {
  value: string;
  label: string;
}

export interface ConditionEditorProps {
  node: NotificationCondition;
  path: ConditionPath;
  removable: boolean;
  allowedFields: readonly string[];
  variables: readonly import('@abs-toolbox/contracts/notifications').NotificationVariable[];
  users: ConditionOption[];
  libraries: ConditionOption[];
  libraryReason?: string | undefined;
  userReason?: string | undefined;
  retryLibraries?: (() => void) | undefined;
  retryUsers?: (() => void) | undefined;
  onUpdate(path: ConditionPath, next: NotificationCondition): void;
  onRemove(path: ConditionPath): void;
}

export interface ChannelEditorProps {
  channels: Channel[];
  onSaved(): void;
}
export interface TemplateEditorProps {
  templates: Template[];
  onSaved(): void;
}
export interface RuleEditorProps {
  rules: Rule[];
  channels: Channel[];
  templates: Template[];
  servers: Server[];
  onSaved(): void;
}

export interface NotificationPreset {
  id: string;
  label: string;
  eventType: string;
  title: string;
  body: string;
}

export interface LiquidEditorProps {
  variables: readonly import('@abs-toolbox/contracts/notifications').NotificationVariable[];
  label: string;
  value: string;
  multiline?: boolean;
  onChange(value: string): void;
}
