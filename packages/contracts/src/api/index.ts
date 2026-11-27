import { absMetricsContract } from './abs-metrics.js';
export * from './abs-metrics.js';
import { scanSettingsSchema } from './scan-settings.js';
export * from './scan-settings.js';
import { rssEncodingOptionsSchema, rssContainerCompatible, rssProxyContract } from './rss-proxy.js';
export * from './rss-proxy.js';
import {
  libraryWatchInputSchema,
  libraryWatchUpdateSchema,
  libraryWatchSchema,
  watchMoveSchema,
} from './library-watch.js';
export * from './library-watch.js';
export type * from './types.js';
import { notificationEventTypeSchema } from '../notifications/index.js';
import { initContract } from '@ts-rest/core';
import { z } from 'zod';
import { domainEventSchema } from '../domain/index.js';

const contract = initContract();

export const meResponseSchema = z.object({
  id: z.string(),
  displayName: z.string(),
  authMode: z.enum(['oidc', 'disabled']),
});
export const serverResponseSchema = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  adminSocketConnected: z.boolean(),
});
export const serverUrlSchema = z
  .string()
  .url()
  .refine((value) => {
    const url = new URL(value);
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  }, 'Use an HTTP(S) server URL without credentials, query or fragment');
export const serverInputSchema = z.object({
  name: z.string().min(1),
  url: serverUrlSchema,
  adminApiToken: z.string().min(1),
});
export const serverUpdateSchema = serverInputSchema.extend({
  adminApiToken: z.string().min(1).optional(),
});
export const serverTestResponseSchema = z.object({
  rest: z.boolean(),
  adminIdentity: z.boolean(),
  socket: z.boolean(),
  libraries: z.number().int().nonnegative(),
  error: z.string().nullable(),
});
export const libraryResponseSchema = z.object({ id: z.string(), name: z.string() });
export const filterDataResponseSchema = z.object({
  authorOptions: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
  seriesOptions: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
  authors: z.array(z.string()),
  narrators: z.array(z.string()),
  genres: z.array(z.string()),
  tags: z.array(z.string()),
  series: z.array(z.string()),
  publishers: z.array(z.string()),
  languages: z.array(z.string()),
  publishedDecades: z.array(z.string()),
});
export const systemStatusResponseSchema = z.object({
  ready: z.boolean(),
  authMode: z.enum(['oidc', 'disabled']),
  servers: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      adminSocketConnected: z.boolean(),
      reconciliationRequired: z.boolean(),
      userSocketsConnected: z.number().int().nonnegative(),
      userSocketsConfigured: z.number().int().nonnegative(),
      captureMode: z.enum(['disabled', 'all', 'selected']),
      error: z.string().nullable(),
    }),
  ),
});
export const jobResponseSchema = z.object({
  id: z.string(),
  kind: z.string(),
  status: z.string(),
  attempt: z.number(),
  maxAttempts: z.number(),
  runAfter: z.string(),
  error: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export const absEventResponseSchema = z.object({
  id: z.string(),
  serverId: z.string(),
  connectionKind: z.string(),
  userId: z.string().nullable(),
  eventName: z.string(),
  audience: z.string().nullable(),
  validation: z.string(),
  payload: z.unknown(),
  domainEvent: domainEventSchema.nullable(),
  receivedAt: z.string(),
});
export const smartListResponseSchema = z.object({
  ...scanSettingsSchema.shape,
  id: z.string(),
  serverId: z.string(),
  libraryId: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  targetKind: z.enum(['collection', 'playlist']),
  absTargetId: z.string().nullable(),
  rule: z.unknown(),
  order: z.object({
    field: z.enum(['title', 'author', 'series', 'publishedYear', 'addedAt']),
    direction: z.enum(['asc', 'desc']),
  }),
  status: z.string(),
  lastReconciledAt: z.string().nullable(),
  lastError: z.string().nullable(),
  matches: z.number().int().nonnegative(),
});
export const smartListInputSchema = z.object({
  ...scanSettingsSchema.shape,
  serverId: z.string().min(1),
  libraryId: z.string().min(1),
  name: z.string().min(1),
  target: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('collection') }),
    z.object({ kind: z.literal('playlist'), ownerUserId: z.string().min(1) }),
  ]),
  rule: z.unknown(),
  order: z.object({
    field: z.enum(['title', 'author', 'series', 'publishedYear', 'addedAt']),
    direction: z.enum(['asc', 'desc']),
  }),
  enabled: z.boolean().default(true),
});
export const smartListPreviewResponseSchema = z.object({
  count: z.number().int().nonnegative(),
  items: z.array(z.object({ id: z.string(), title: z.string() })),
  leafCounts: z.array(z.number().int().nonnegative()),
});
export const smartListUpdateSchema = smartListInputSchema
  .pick({
    name: true,
    rule: true,
    order: true,
    enabled: true,
  })
  .extend({
    scanMode: scanSettingsSchema.shape.scanMode.removeDefault().optional(),
    scanIntervalMinutes: scanSettingsSchema.shape.scanIntervalMinutes.removeDefault().optional(),
  });
export const smartListSyncRunSchema = z.object({
  id: z.string(),
  trigger: z.string(),
  status: z.string(),
  desiredCount: z.number().nullable(),
  actualBeforeCount: z.number().nullable(),
  addedCount: z.number().nullable(),
  removedCount: z.number().nullable(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  error: z.string().nullable(),
});
export const conversionProfileSchema = z.object({
  rssEncoding: rssEncodingOptionsSchema.optional(),
  id: z.string(),
  name: z.string(),
  codec: z.enum(['aac', 'opus', 'copy']),
  bitrateKbps: z.number().int(),
  channels: z.union([z.literal(1), z.literal(2)]),
  embedMetadata: z.boolean(),
});
export const conversionProfileInputSchema = conversionProfileSchema
  .omit({ id: true })
  .refine(
    (profile) =>
      !profile.rssEncoding || rssContainerCompatible(profile.codec, profile.rssEncoding.container),
    'Container is incompatible with the selected codec',
  );
export const conversionPolicySchema = z.object({
  id: z.string(),
  name: z.string(),
  serverId: z.string().nullable(),
  libraryId: z.string().nullable(),
  enabled: z.boolean(),
  maxParallel: z.number().int(),
  startDelaySeconds: z.number().int(),
  dryRun: z.boolean(),
});
export const conversionPolicyInputSchema = conversionPolicySchema.omit({ id: true });
export const conversionPolicyUpdateSchema = conversionPolicyInputSchema;
export const conversionConditionSchema = z.object({
  codecs: z.array(z.string()),
  excludedCodecs: z.array(z.string().min(1)).optional(),
  minBitrateKbps: z.number().nullable(),
  maxBitrateKbps: z.number().nullable(),
  channels: z.number().int().nullable(),
});
export const conversionInputProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  condition: conversionConditionSchema,
});
export const conversionInputProfileInputSchema = conversionInputProfileSchema.omit({ id: true });
export const conversionRuleSchema = z.object({
  id: z.string(),
  policyId: z.string(),
  position: z.number().int(),
  enabled: z.boolean(),
  condition: conversionConditionSchema,
  inputProfileId: z.string().nullable(),
  profileId: z.string(),
});
export const conversionRuleInputSchema = conversionRuleSchema.omit({ id: true });
export const conversionRunSchema = z.object({
  id: z.string(),
  serverId: z.string(),
  libraryItemId: z.string(),
  itemTitle: z.string(),
  policyId: z.string(),
  profileId: z.string(),
  status: z.string(),
  source: z.object({
    codec: z.string(),
    bitrateKbps: z.number().nullable(),
    channels: z.number().nullable(),
  }),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  error: z.string().nullable(),
});
export const conversionPreviewInputSchema = z.object({
  serverId: z.string(),
  itemId: z.string(),
  policyId: z.string(),
});
export const conversionPreviewSchema = z.object({
  source: conversionRunSchema.shape.source.nullable(),
  decision: z
    .object({
      action: z.enum(['convert', 'compliant', 'excluded', 'no-rule']),
      ruleId: z.string().nullable(),
      profileId: z.string().nullable(),
      reasons: z.array(z.string()),
    })
    .nullable(),
});
export const conversionBackfillInputSchema = z.object({
  serverId: z.string().min(1),
  libraryId: z.string().min(1),
  policyId: z.string().min(1),
});
export const conversionBackfillPreviewSchema = z.object({
  scanned: z.number().int().nonnegative(),
  wouldConvert: z.number().int().nonnegative(),
  compliant: z.number().int().nonnegative(),
  excluded: z.number().int().nonnegative(),
  unavailable: z.number().int().nonnegative(),
});
export const absUserSchema = z.object({
  usesPrimaryConnection: z.boolean().default(false),
  userId: z.string(),
  username: z.string(),
  userType: z.string(),
  selected: z.boolean(),
  socketConnected: z.boolean(),
});
export const userCaptureSchema = z.object({
  mode: z.enum(['disabled', 'all', 'selected']),
  selectedUserIds: z.array(z.string()),
  revokeManagedTokens: z.boolean().default(true),
});
export const userCaptureResponseSchema = z.object({
  mode: z.enum(['disabled', 'all', 'selected']),
  selectedUserIds: z.array(z.string()),
  connected: z.number().int(),
});
export const notificationChannelInputSchema = z.discriminatedUnion('provider', [
  z.object({
    provider: z.literal('ntfy'),
    name: z.string().min(1),
    baseUrl: serverUrlSchema,
    topic: z.string().min(1),
    token: z.string().optional(),
  }),
  z.object({
    provider: z.literal('discord'),
    name: z.string().min(1),
    webhookUrl: z.string().url(),
  }),
]);
export const notificationChannelUpdateSchema = z.discriminatedUnion('provider', [
  z.object({
    provider: z.literal('ntfy'),
    name: z.string().min(1),
    baseUrl: serverUrlSchema,
    topic: z.string().min(1),
    token: z.string().optional(),
    removeSecret: z.boolean().default(false),
  }),
  z.object({
    provider: z.literal('discord'),
    name: z.string().min(1),
    webhookUrl: z.string().url().optional(),
  }),
]);
export const notificationChannelSchema = z.object({
  id: z.string(),
  name: z.string(),
  provider: z.enum(['ntfy', 'discord']),
  enabled: z.boolean(),
  secretConfigured: z.boolean(),
  baseUrl: z.string().nullable(),
  topic: z.string().nullable(),
});
export const notificationTemplateSchema = z.object({
  eventType: z.string(),
  id: z.string(),
  name: z.string(),
  title: z.string(),
  body: z.string(),
});
export const notificationTemplateInputSchema = notificationTemplateSchema
  .omit({ id: true })
  .extend({ eventType: notificationEventTypeSchema });
export const notificationRuleSchema = z.object({
  serverId: z.string().min(1),
  id: z.string(),
  name: z.string(),
  eventType: z.string(),
  condition: z.unknown(),
  enabled: z.boolean(),
});
export const notificationRuleInputSchema = notificationRuleSchema
  .omit({ id: true })
  .extend({ serverId: z.string().min(1), eventType: notificationEventTypeSchema });
export const notificationActionSchema = z.object({
  id: z.string(),
  ruleId: z.string(),
  position: z.number().int(),
  channelId: z.string(),
  templateId: z.string(),
});
export const notificationActionInputSchema = notificationActionSchema.omit({ id: true });
export const notificationAutomationInputSchema = notificationRuleInputSchema.extend({
  channelId: z.string().min(1),
  templateId: z.string().min(1),
});
export const notificationDeliverySchema = z.object({
  id: z.string(),
  ruleId: z.string().nullable(),
  channelId: z.string(),
  eventId: z.string(),
  status: z.string(),
  attempt: z.number().int(),
  responseCode: z.number().nullable(),
  error: z.string().nullable(),
  createdAt: z.string(),
  sentAt: z.string().nullable(),
});
export const notificationPreviewInputSchema = z.object({
  eventType: notificationEventTypeSchema,
  title: z.string(),
  body: z.string(),
  context: z.record(z.string(), z.unknown()),
});
export const notificationPreviewSchema = z.object({ title: z.string(), body: z.string() });

export const apiContract = contract.router({
  ...rssProxyContract,
  ...absMetricsContract,
  libraryWatches: {
    method: 'GET',
    path: '/api/library-watches',
    responses: { 200: z.array(libraryWatchSchema) },
  },
  createLibraryWatch: {
    method: 'POST',
    path: '/api/library-watches',
    body: libraryWatchInputSchema,
    responses: { 201: libraryWatchSchema, 422: z.object({ error: z.string() }) },
  },
  updateLibraryWatch: {
    method: 'PUT',
    path: '/api/library-watches/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    body: libraryWatchUpdateSchema,
    responses: {
      200: libraryWatchSchema,
      404: z.object({ error: z.string() }),
      422: z.object({ error: z.string() }),
    },
  },
  deleteLibraryWatch: {
    method: 'DELETE',
    path: '/api/library-watches/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    body: contract.noBody(),
    responses: {
      204: contract.noBody(),
      404: z.object({ error: z.string() }),
      409: z.object({ error: z.string() }),
    },
  },
  scanLibraryWatch: {
    method: 'POST',
    path: '/api/library-watches/:id/scan',
    pathParams: z.object({ id: z.string().min(1) }),
    body: contract.noBody(),
    responses: { 202: z.object({ queued: z.boolean() }), 422: z.object({ error: z.string() }) },
  },
  libraryWatchHistory: {
    method: 'GET',
    path: '/api/library-watches/:id/history',
    pathParams: z.object({ id: z.string().min(1) }),
    responses: { 200: z.array(watchMoveSchema) },
  },
  me: {
    method: 'GET',
    path: '/api/me',
    responses: { 200: meResponseSchema },
  },
  systemStatus: {
    method: 'GET',
    path: '/api/system/status',
    responses: { 200: systemStatusResponseSchema },
  },
  servers: {
    method: 'GET',
    path: '/api/servers',
    responses: { 200: z.array(serverResponseSchema) },
  },
  testServer: {
    method: 'POST',
    path: '/api/servers/test',
    body: serverInputSchema,
    responses: { 200: serverTestResponseSchema },
  },
  createServer: {
    method: 'POST',
    path: '/api/servers',
    body: serverInputSchema,
    responses: {
      201: serverResponseSchema,
      422: z.object({ error: z.string() }),
      503: z.object({ error: z.string() }),
    },
  },
  updateServer: {
    method: 'PUT',
    path: '/api/servers/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    body: serverUpdateSchema,
    responses: {
      200: serverResponseSchema,
      404: z.object({ error: z.string() }),
      422: z.object({ error: z.string() }),
      503: z.object({ error: z.string() }),
    },
  },
  serverLibraries: {
    method: 'GET',
    path: '/api/servers/:id/libraries',
    pathParams: z.object({ id: z.string().min(1) }),
    responses: { 200: z.array(libraryResponseSchema), 404: z.object({ error: z.string() }) },
  },
  searchLibraryBooks: {
    method: 'GET',
    path: '/api/servers/:serverId/libraries/:libraryId/search',
    pathParams: z.object({ serverId: z.string(), libraryId: z.string() }),
    query: z.object({ q: z.string().min(1) }),
    responses: {
      200: z.array(z.object({ id: z.string(), title: z.string() })),
      404: z.object({ error: z.string() }),
    },
  },
  libraryFilterData: {
    method: 'GET',
    path: '/api/servers/:serverId/libraries/:libraryId/filter-data',
    pathParams: z.object({ serverId: z.string().min(1), libraryId: z.string().min(1) }),
    responses: { 200: filterDataResponseSchema, 404: z.object({ error: z.string() }) },
  },
  serverUsers: {
    method: 'GET',
    path: '/api/servers/:id/users',
    pathParams: z.object({ id: z.string() }),
    responses: { 200: z.array(absUserSchema), 404: z.object({ error: z.string() }) },
  },
  userCapture: {
    method: 'PUT',
    path: '/api/servers/:id/user-capture',
    pathParams: z.object({ id: z.string() }),
    body: userCaptureSchema,
    responses: {
      200: z.object({ mode: z.enum(['disabled', 'all', 'selected']), connected: z.number().int() }),
      404: z.object({ error: z.string() }),
      422: z.object({ error: z.string() }),
    },
  },
  getUserCapture: {
    method: 'GET',
    path: '/api/servers/:id/user-capture',
    pathParams: z.object({ id: z.string() }),
    responses: { 200: userCaptureResponseSchema, 404: z.object({ error: z.string() }) },
  },
  jobs: {
    method: 'GET',
    path: '/api/jobs',
    responses: { 200: z.array(jobResponseSchema) },
  },
  events: {
    method: 'GET',
    path: '/api/events',
    query: z.object({ serverId: z.string().optional() }),
    responses: { 200: z.array(absEventResponseSchema) },
  },
  conversionScanSettings: {
    method: 'GET',
    path: '/api/conversions/scan-settings',
    responses: { 200: scanSettingsSchema },
  },
  updateConversionScanSettings: {
    method: 'PUT',
    path: '/api/conversions/scan-settings',
    body: scanSettingsSchema,
    responses: { 200: scanSettingsSchema, 422: z.object({ error: z.string() }) },
  },
  conversionProfiles: {
    method: 'GET',
    path: '/api/conversions/profiles',
    responses: { 200: z.array(conversionProfileSchema) },
  },
  createConversionProfile: {
    method: 'POST',
    path: '/api/conversions/profiles',
    body: conversionProfileInputSchema,
    responses: { 201: conversionProfileSchema, 422: z.object({ error: z.string() }) },
  },
  updateConversionProfile: {
    method: 'PUT',
    path: '/api/conversions/profiles/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    body: conversionProfileInputSchema,
    responses: {
      200: conversionProfileSchema,
      404: z.object({ error: z.string() }),
      422: z.object({ error: z.string() }),
    },
  },
  conversionInputProfiles: {
    method: 'GET',
    path: '/api/conversions/input-profiles',
    responses: { 200: z.array(conversionInputProfileSchema) },
  },
  createConversionInputProfile: {
    method: 'POST',
    path: '/api/conversions/input-profiles',
    body: conversionInputProfileInputSchema,
    responses: { 201: conversionInputProfileSchema, 422: z.object({ error: z.string() }) },
  },
  updateConversionInputProfile: {
    method: 'PUT',
    path: '/api/conversions/input-profiles/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    body: conversionInputProfileInputSchema,
    responses: {
      200: conversionInputProfileSchema,
      404: z.object({ error: z.string() }),
      422: z.object({ error: z.string() }),
    },
  },
  conversionPolicies: {
    method: 'GET',
    path: '/api/conversions/policies',
    responses: { 200: z.array(conversionPolicySchema) },
  },
  createConversionPolicy: {
    method: 'POST',
    path: '/api/conversions/policies',
    body: conversionPolicyInputSchema,
    responses: { 201: conversionPolicySchema, 422: z.object({ error: z.string() }) },
  },
  updateConversionPolicy: {
    method: 'PUT',
    path: '/api/conversions/policies/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    body: conversionPolicyUpdateSchema,
    responses: {
      200: conversionPolicySchema,
      404: z.object({ error: z.string() }),
      422: z.object({ error: z.string() }),
    },
  },
  conversionRules: {
    method: 'GET',
    path: '/api/conversions/rules/:policyId',
    pathParams: z.object({ policyId: z.string() }),
    responses: { 200: z.array(conversionRuleSchema) },
  },
  createConversionRule: {
    method: 'POST',
    path: '/api/conversions/rules',
    body: conversionRuleInputSchema,
    responses: { 201: conversionRuleSchema, 422: z.object({ error: z.string() }) },
  },
  createConversionRules: {
    method: 'POST',
    path: '/api/conversions/rules/batch',
    body: z.object({
      policyId: z.string().min(1),
      inputProfileIds: z
        .array(z.string().min(1))
        .min(1)
        .max(100)
        .refine((ids) => new Set(ids).size === ids.length, 'Choose each input profile once'),
      profileId: z.string().min(1),
    }),
    responses: { 201: z.array(conversionRuleSchema), 422: z.object({ error: z.string() }) },
  },
  setConversionRuleEnabled: {
    method: 'PATCH',
    path: '/api/conversions/rules/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    body: z.object({ enabled: z.boolean() }),
    responses: { 200: conversionRuleSchema, 404: z.object({ error: z.string() }) },
  },
  moveConversionRule: {
    method: 'POST',
    path: '/api/conversions/rules/:id/move',
    pathParams: z.object({ id: z.string().min(1) }),
    body: z.object({ direction: z.enum(['up', 'down']) }),
    responses: { 200: z.array(conversionRuleSchema), 404: z.object({ error: z.string() }) },
  },
  deleteConversionRule: {
    method: 'DELETE',
    path: '/api/conversions/rules/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    responses: { 204: z.undefined(), 404: z.object({ error: z.string() }) },
  },
  deleteConversionProfile: {
    method: 'DELETE',
    path: '/api/conversions/profiles/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    responses: {
      204: z.undefined(),
      404: z.object({ error: z.string() }),
      409: z.object({ error: z.string() }),
    },
  },
  deleteConversionInputProfile: {
    method: 'DELETE',
    path: '/api/conversions/input-profiles/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    responses: {
      204: z.undefined(),
      404: z.object({ error: z.string() }),
      409: z.object({ error: z.string() }),
    },
  },
  deleteConversionPolicy: {
    method: 'DELETE',
    path: '/api/conversions/policies/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    responses: {
      204: z.undefined(),
      404: z.object({ error: z.string() }),
      409: z.object({ error: z.string() }),
    },
  },
  deleteConversionRun: {
    method: 'DELETE',
    path: '/api/conversions/runs/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    responses: {
      204: z.undefined(),
      404: z.object({ error: z.string() }),
      409: z.object({ error: z.string() }),
    },
  },
  conversionRuns: {
    method: 'GET',
    path: '/api/conversions/runs',
    responses: { 200: z.array(conversionRunSchema) },
  },
  deleteNotificationRule: {
    method: 'DELETE',
    path: '/api/notifications/rules/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    body: contract.noBody(),
    responses: {
      204: contract.noBody(),
      404: z.object({ error: z.string() }),
      409: z.object({ error: z.string() }),
    },
  },
  deleteNotificationChannel: {
    method: 'DELETE',
    path: '/api/notifications/channels/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    body: contract.noBody(),
    responses: {
      204: contract.noBody(),
      404: z.object({ error: z.string() }),
      409: z.object({ error: z.string() }),
    },
  },
  deleteNotificationTemplate: {
    method: 'DELETE',
    path: '/api/notifications/templates/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    body: contract.noBody(),
    responses: {
      204: contract.noBody(),
      404: z.object({ error: z.string() }),
      409: z.object({ error: z.string() }),
    },
  },
  deleteSmartList: {
    method: 'DELETE',
    path: '/api/smart-lists/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    body: contract.noBody(),
    responses: {
      204: contract.noBody(),
      404: z.object({ error: z.string() }),
      409: z.object({ error: z.string() }),
    },
  },
  notificationChannels: {
    method: 'GET',
    path: '/api/notifications/channels',
    responses: { 200: z.array(notificationChannelSchema) },
  },
  createNotificationChannel: {
    method: 'POST',
    path: '/api/notifications/channels',
    body: notificationChannelInputSchema,
    responses: { 201: notificationChannelSchema, 422: z.object({ error: z.string() }) },
  },
  updateNotificationChannel: {
    method: 'PUT',
    path: '/api/notifications/channels/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    body: notificationChannelUpdateSchema,
    responses: {
      200: notificationChannelSchema,
      404: z.object({ error: z.string() }),
      422: z.object({ error: z.string() }),
    },
  },
  testNotificationChannel: {
    method: 'POST',
    path: '/api/notifications/channels/:id/test',
    pathParams: z.object({ id: z.string().min(1) }),
    body: contract.noBody(),
    responses: {
      200: z.object({ delivered: z.boolean() }),
      404: z.object({ error: z.string() }),
      422: z.object({ error: z.string() }),
    },
  },
  notificationTemplates: {
    method: 'GET',
    path: '/api/notifications/templates',
    responses: { 200: z.array(notificationTemplateSchema) },
  },
  createNotificationTemplate: {
    method: 'POST',
    path: '/api/notifications/templates',
    body: notificationTemplateInputSchema,
    responses: { 201: notificationTemplateSchema, 422: z.object({ error: z.string() }) },
  },
  updateNotificationTemplate: {
    method: 'PUT',
    path: '/api/notifications/templates/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    body: notificationTemplateInputSchema,
    responses: {
      200: notificationTemplateSchema,
      404: z.object({ error: z.string() }),
      422: z.object({ error: z.string() }),
    },
  },
  notificationRules: {
    method: 'GET',
    path: '/api/notifications/rules',
    responses: { 200: z.array(notificationRuleSchema) },
  },
  createNotificationRule: {
    method: 'POST',
    path: '/api/notifications/rules',
    body: notificationRuleInputSchema,
    responses: { 201: notificationRuleSchema, 422: z.object({ error: z.string() }) },
  },
  setNotificationRuleEnabled: {
    method: 'PATCH',
    path: '/api/notifications/rules/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    body: z.object({ enabled: z.boolean() }),
    responses: {
      200: notificationRuleSchema,
      404: z.object({ error: z.string() }),
      422: z.object({ error: z.string() }),
    },
  },
  createNotificationAutomation: {
    method: 'POST',
    path: '/api/notifications/automations',
    body: notificationAutomationInputSchema,
    responses: { 201: notificationRuleSchema, 422: z.object({ error: z.string() }) },
  },
  updateNotificationAutomation: {
    method: 'PUT',
    path: '/api/notifications/automations/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    body: notificationAutomationInputSchema,
    responses: {
      200: notificationRuleSchema,
      404: z.object({ error: z.string() }),
      422: z.object({ error: z.string() }),
    },
  },
  notificationActions: {
    method: 'GET',
    path: '/api/notifications/rules/:ruleId/actions',
    pathParams: z.object({ ruleId: z.string() }),
    responses: { 200: z.array(notificationActionSchema) },
  },
  createNotificationAction: {
    method: 'POST',
    path: '/api/notifications/actions',
    body: notificationActionInputSchema,
    responses: { 201: notificationActionSchema, 422: z.object({ error: z.string() }) },
  },
  notificationDeliveries: {
    method: 'GET',
    path: '/api/notifications/deliveries',
    responses: { 200: z.array(notificationDeliverySchema) },
  },
  previewNotification: {
    method: 'POST',
    path: '/api/notifications/preview',
    body: notificationPreviewInputSchema,
    responses: { 200: notificationPreviewSchema, 422: z.object({ error: z.string() }) },
  },
  previewConversion: {
    method: 'POST',
    path: '/api/conversions/preview',
    body: conversionPreviewInputSchema,
    responses: { 200: conversionPreviewSchema, 422: z.object({ error: z.string() }) },
  },
  previewConversionBackfill: {
    method: 'POST',
    path: '/api/conversions/backfills/preview',
    body: conversionBackfillInputSchema,
    responses: { 200: conversionBackfillPreviewSchema, 422: z.object({ error: z.string() }) },
  },
  startConversionBackfill: {
    method: 'POST',
    path: '/api/conversions/backfills',
    body: conversionBackfillInputSchema,
    responses: { 202: z.object({ jobId: z.string() }), 422: z.object({ error: z.string() }) },
  },
  smartLists: {
    method: 'GET',
    path: '/api/smart-lists',
    responses: { 200: z.array(smartListResponseSchema) },
  },
  createSmartList: {
    method: 'POST',
    path: '/api/smart-lists',
    body: smartListInputSchema,
    responses: { 201: smartListResponseSchema, 422: z.object({ error: z.string() }) },
  },
  updateSmartList: {
    method: 'PUT',
    path: '/api/smart-lists/:id',
    pathParams: z.object({ id: z.string().min(1) }),
    body: smartListUpdateSchema,
    responses: {
      200: smartListResponseSchema,
      404: z.object({ error: z.string() }),
      422: z.object({ error: z.string() }),
    },
  },
  smartListHistory: {
    method: 'GET',
    path: '/api/smart-lists/:id/history',
    pathParams: z.object({ id: z.string().min(1) }),
    responses: { 200: z.array(smartListSyncRunSchema) },
  },
  previewSmartList: {
    method: 'POST',
    path: '/api/smart-lists/preview',
    body: smartListInputSchema,
    responses: { 200: smartListPreviewResponseSchema, 422: z.object({ error: z.string() }) },
  },
  reconcileSmartList: {
    method: 'POST',
    path: '/api/smart-lists/:id/reconcile',
    pathParams: z.object({ id: z.string().min(1) }),
    body: contract.noBody(),
    responses: { 202: z.object({ queued: z.boolean() }), 404: z.object({ error: z.string() }) },
  },
});
