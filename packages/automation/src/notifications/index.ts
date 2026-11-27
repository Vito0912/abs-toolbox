import {
  notificationEvent,
  notificationSampleContext,
  notificationContext,
} from '@abs-toolbox/contracts/notifications';
import type { RuleNode } from '../rules/types.js';
import { Liquid } from 'liquidjs';
import { z } from 'zod';
import { evaluateRule } from '../rules/index.js';
import type {
  NotificationPredicate,
  NotificationProvider,
  RenderedNotification,
  DeliveryResult,
} from './types.js';
export type {
  NotificationPredicate,
  NotificationRule,
  NotificationChannel,
  NotificationTemplate,
  NotificationAction,
  RenderedNotification,
  DeliveryResult,
  NotificationProvider,
} from './types.js';

export const notificationPredicateSchema = z.object({
  field: z.string().min(1),
  operator: z.enum(['is', 'is-not', 'contains', 'not-contains', 'starts-with', 'ends-with']),
  caseSensitive: z.boolean().optional(),
  value: z.string().min(1),
});
export const notificationConditionSchema: z.ZodType<RuleNode<NotificationPredicate>> = z.lazy(() =>
  z.union([
    z
      .object({
        type: z.literal('group'),
        operator: z.enum(['and', 'or']),
        children: z.array(notificationConditionSchema),
      })
      .refine(
        (node) => node.operator === 'and' || node.children.length > 0,
        'Add at least one condition to an OR group',
      ),
    z.object({ type: z.literal('predicate'), predicate: notificationPredicateSchema }),
  ]),
);
export const ntfyConfigSchema = z.object({ baseUrl: z.string().url(), topic: z.string().min(1) });
export const discordConfigSchema = z.object({}).strict();

const liquid = new Liquid({
  strictVariables: true,
  strictFilters: true,
  lenientIf: true,
  parseLimit: 50_000,
  renderLimit: 100_000,
  memoryLimit: 2_000_000,
});

export async function renderNotification(
  title: string,
  body: string,
  context: Record<string, unknown>,
): Promise<RenderedNotification> {
  return {
    title: await liquid.parseAndRender(title, context),
    body: await liquid.parseAndRender(body, context),
  };
}

export async function validateNotificationTemplate(
  title: string,
  body: string,
  eventType: string,
): Promise<void> {
  const definition = notificationEvent(eventType);
  if (!definition) throw new Error('Choose a supported notification event');
  for (const text of [title, body]) {
    for (const variable of await liquid.globalFullVariables(text)) {
      if (
        !definition.variables.some(
          (entry) =>
            entry.path === variable ||
            entry.path.startsWith(`${variable}.`) ||
            (entry.format === 'json' && variable.startsWith(`${entry.path}.`)),
        )
      ) {
        throw new Error(`${variable} is not available for ${definition.label}`);
      }
    }
  }
  const sample = notificationSampleContext(eventType);
  if (eventType.startsWith('abs.socket.')) {
    await liquid.parseAndRender(title, sample, { strictVariables: false });
    await liquid.parseAndRender(body, sample, { strictVariables: false });
  } else {
    await renderNotification(title, body, sample);
  }
}

export function validateNotificationCondition(
  condition: unknown,
  eventType: string,
): RuleNode<NotificationPredicate> {
  const parsed = notificationConditionSchema.parse(condition);
  const definition = notificationEvent(eventType);
  if (!definition) throw new Error('Choose a supported notification event');
  function visit(node: RuleNode<NotificationPredicate>) {
    if (node.type === 'group') {
      for (const child of node.children) visit(child);
      return;
    }
    if (!definition!.filters.includes(node.predicate.field))
      throw new Error(`${node.predicate.field} is not a filter for ${definition!.label}`);
    if (!node.predicate.value.trim()) throw new Error('Enter a filter value');
    const variable = definition!.variables.find((entry) => entry.path === node.predicate.field);
    if (typeof variable?.example === 'boolean' && !['true', 'false'].includes(node.predicate.value))
      throw new Error(`${variable.label} requires true or false`);
    if (typeof variable?.example === 'number' && !Number.isFinite(Number(node.predicate.value)))
      throw new Error(`${variable.label} requires a number`);
    if (
      variable &&
      ['boolean', 'number'].includes(typeof variable.example) &&
      !['is', 'is-not'].includes(node.predicate.operator)
    )
      throw new Error(`${variable.label} supports equals or does not equal`);
    if (
      ['libraryId', 'userId'].includes(node.predicate.field) &&
      !['is', 'is-not'].includes(node.predicate.operator)
    )
      throw new Error('Library and User filters support equals or does not equal');
  }
  visit(parsed);
  return parsed;
}

export async function previewNotification(
  title: string,
  body: string,
  eventType: string,
  context: Record<string, unknown>,
) {
  await validateNotificationTemplate(title, body, eventType);
  return renderNotification(title, body, notificationContext(eventType, context));
}

export function notificationMatches(
  condition: ReturnType<typeof notificationConditionSchema.parse>,
  values: Record<string, unknown>,
): boolean {
  return evaluateRule(condition, values, (predicate, current) => {
    const value = current[predicate.field];
    if (value === null || value === undefined) return false;
    const original = typeof value === 'string' ? value : JSON.stringify(value);
    const insensitive =
      !predicate.caseSensitive && !['libraryId', 'userId'].includes(predicate.field);
    const actual = insensitive ? original.toLocaleLowerCase() : original;
    const expected = insensitive ? predicate.value.toLocaleLowerCase() : predicate.value;
    switch (predicate.operator) {
      case 'is':
        return actual === expected;
      case 'is-not':
        return actual !== expected;
      case 'contains':
        return actual.includes(expected);
      case 'not-contains':
        return !actual.includes(expected);
      case 'starts-with':
        return actual.startsWith(expected);
      case 'ends-with':
        return actual.endsWith(expected);
    }
  });
}

export class NotificationDeliveryError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

async function checked(response: Response): Promise<DeliveryResult> {
  const responseText = (await response.text()).slice(0, 2000);
  if (!response.ok) {
    throw new NotificationDeliveryError(
      `Notification provider returned HTTP ${response.status}`,
      response.status,
      response.status === 408 || response.status === 429 || response.status >= 500,
    );
  }
  return { status: response.status, responseText };
}

export const ntfyProvider: NotificationProvider<{ baseUrl: string; topic: string }> = {
  type: 'ntfy',
  async send(config, secret, message) {
    const url = new URL(`${config.baseUrl.replace(/\/$/, '')}/${encodeURIComponent(config.topic)}`);
    const title = /[^\x20-\x7E]/.test(message.title)
      ? `=?UTF-8?B?${Buffer.from(message.title, 'utf8').toString('base64')}?=`
      : message.title;
    const headers: Record<string, string> = {
      Title: title,
      'Content-Type': 'text/plain; charset=utf-8',
    };
    if (secret) {
      headers.Authorization = `Bearer ${secret}`;
    }
    return checked(
      await fetch(url, {
        method: 'POST',
        redirect: 'error',
        headers,
        body: message.body,
        signal: AbortSignal.timeout(15_000),
      }),
    );
  },
};

export const discordProvider: NotificationProvider<Record<string, never>> = {
  type: 'discord',
  async send(_config, secret, message) {
    if (!secret) {
      throw new Error('Discord webhook URL is missing');
    }
    const content = `${message.title}\n${message.body}`.slice(0, 2000);
    return checked(
      await fetch(secret, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
        signal: AbortSignal.timeout(15_000),
      }),
    );
  },
};
