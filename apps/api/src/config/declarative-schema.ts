import { z } from 'zod';
import {
  serverInputSchema,
  userCaptureSchema,
  conversionInputProfileInputSchema,
  conversionPolicyInputSchema,
  conversionRuleInputSchema,
  smartListInputSchema,
  notificationChannelInputSchema,
  notificationTemplateInputSchema,
  notificationRuleInputSchema,
  notificationActionInputSchema,
  libraryWatchInputSchema,
  rssFeedInputSchema,
  scanSettingsSchema,
  absMetricsInputSchema,
} from '@abs-toolbox/contracts/api';
import {
  conversionProfileSchema as outputProfileSchema,
  conversionConditionSchema as inputConditionSchema,
} from '@abs-toolbox/automation/converter';
import { smartRuleSchema } from '@abs-toolbox/automation/smart-lists';

const id = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/);
export const resourceSchemas = {
  servers: serverInputSchema
    .extend({ capture: userCaptureSchema.optional() })
    .safeExtend({ id })
    .strict(),
  conversionInputProfiles: conversionInputProfileInputSchema
    .extend({ condition: inputConditionSchema })
    .safeExtend({ id })
    .strict(),
  conversionProfiles: outputProfileSchema.safeExtend({ id }).strict(),
  conversionPolicies: conversionPolicyInputSchema
    .extend({
      name: z.string().min(1),
      maxParallel: z.number().int().min(1).max(32),
      startDelaySeconds: z.number().int().nonnegative(),
    })
    .safeExtend({ id })
    .strict(),
  conversionRules: conversionRuleInputSchema
    .extend({
      position: z.number().int().nonnegative(),
      condition: inputConditionSchema,
    })
    .safeExtend({ id })
    .strict(),
  smartLists: smartListInputSchema.extend({ rule: smartRuleSchema }).safeExtend({ id }).strict(),
  notificationChannels: z.union([
    notificationChannelInputSchema.options[0]
      .extend({ enabled: z.boolean().default(true) })
      .safeExtend({ id })
      .strict(),
    notificationChannelInputSchema.options[1]
      .extend({ enabled: z.boolean().default(true) })
      .safeExtend({ id })
      .strict(),
  ]),
  notificationTemplates: notificationTemplateInputSchema.safeExtend({ id }).strict(),
  notificationRules: notificationRuleInputSchema.safeExtend({ id }).strict(),
  notificationActions: notificationActionInputSchema.safeExtend({ id }).strict(),
  libraryWatches: libraryWatchInputSchema.safeExtend({ id }).strict(),
  rssFeeds: rssFeedInputSchema.safeExtend({ id }).strict(),
};
export type ResourceKind = keyof typeof resourceSchemas;
export const resourceKinds = Object.keys(resourceSchemas) as ResourceKind[];
const conversionSchema = z
  .object({
    inputProfiles: z.array(resourceSchemas.conversionInputProfiles).default([]),
    profiles: z.array(resourceSchemas.conversionProfiles).default([]),
    policies: z.array(resourceSchemas.conversionPolicies).default([]),
    rules: z.array(resourceSchemas.conversionRules).default([]),
    scan: scanSettingsSchema.strict().optional(),
  })
  .strict();
const notificationsSchema = z
  .object({
    channels: z.array(resourceSchemas.notificationChannels).default([]),
    templates: z.array(resourceSchemas.notificationTemplates).default([]),
    rules: z.array(resourceSchemas.notificationRules).default([]),
    actions: z.array(resourceSchemas.notificationActions).default([]),
  })
  .strict();

export const declarativeSchema = z
  .object({
    version: z.literal(1),
    settings: z.record(z.string(), z.unknown()).optional(),
    servers: z.array(resourceSchemas.servers).default([]),
    conversion: conversionSchema.optional(),
    smartLists: z.array(resourceSchemas.smartLists).default([]),
    notifications: notificationsSchema.optional(),
    libraryWatches: z.array(resourceSchemas.libraryWatches).default([]),
    rssProxy: z
      .object({
        enabled: z.boolean().optional(),
        feeds: z.array(resourceSchemas.rssFeeds).default([]),
      })
      .strict()
      .optional(),
    absMetrics: absMetricsInputSchema.optional(),
  })
  .strict()
  .transform(({ conversion, notifications, rssProxy, ...rest }) => ({
    ...rest,
    conversionInputProfiles: conversion?.inputProfiles ?? [],
    conversionProfiles: conversion?.profiles ?? [],
    conversionPolicies: conversion?.policies ?? [],
    conversionRules: conversion?.rules ?? [],
    conversionScan: conversion?.scan,
    notificationChannels: notifications?.channels ?? [],
    notificationTemplates: notifications?.templates ?? [],
    notificationRules: notifications?.rules ?? [],
    notificationActions: notifications?.actions ?? [],
    rssFeeds: rssProxy?.feeds ?? [],
    rssProxy: rssProxy?.enabled === undefined ? undefined : { enabled: rssProxy.enabled },
  }));

export function configurationDocument(input: Record<string, unknown>): Record<string, unknown> {
  const {
    conversionInputProfiles,
    conversionProfiles,
    conversionPolicies,
    conversionRules,
    conversionScan,
    notificationChannels,
    notificationTemplates,
    notificationRules,
    notificationActions,
    rssFeeds,
    rssProxy,
    ...rest
  } = input;
  const present = (entries: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== undefined));
  const conversion = present({
    inputProfiles: conversionInputProfiles,
    profiles: conversionProfiles,
    policies: conversionPolicies,
    rules: conversionRules,
    scan: conversionScan,
  });
  const notifications = present({
    channels: notificationChannels,
    templates: notificationTemplates,
    rules: notificationRules,
    actions: notificationActions,
  });
  const rss = present({ ...(rssProxy as { enabled?: boolean } | undefined), feeds: rssFeeds });
  return {
    ...rest,
    ...(Object.keys(conversion).length ? { conversion } : {}),
    ...(Object.keys(notifications).length ? { notifications } : {}),
    ...(Object.keys(rss).length ? { rssProxy: rss } : {}),
  };
}
export type DeclarativeConfig = z.infer<typeof declarativeSchema>;

export function parseDeclarativeConfig(input: unknown): DeclarativeConfig {
  const parsed = declarativeSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(
      `Invalid YAML configuration at ${parsed.error.issues.map((issue) => (issue.code === 'unrecognized_keys' ? [...issue.path, ...issue.keys].join('.') : issue.path.join('.') || 'root')).join(', ')}`,
    );
  }
  for (const kind of resourceKinds) {
    const ids = parsed.data[kind].map((entry) => entry.id);
    if (ids.length !== new Set(ids).size) throw new Error(`Duplicate IDs in ${kind}`);
  }
  const positions = new Set<string>();
  for (const rule of parsed.data.conversionRules) {
    const key = `${rule.policyId}:${rule.position}`;
    if (positions.has(key))
      throw new Error(`Duplicate conversion rule position in policy ${rule.policyId}`);
    positions.add(key);
  }
  return parsed.data;
}
