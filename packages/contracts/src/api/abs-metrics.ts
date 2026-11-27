import { initContract } from '@ts-rest/core';
import { z } from 'zod';
import { scanModeSchema } from './scan-settings.js';

export const absMetricsSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  scanMode: scanModeSchema.exclude(['manual']).default('on-reconnect'),
  scanIntervalMinutes: z.number().int().min(1).max(10080).default(60),
});
export const absMetricsInputSchema = absMetricsSettingsSchema
  .extend({
    scrapeToken: z.string().min(16).max(256).optional(),
  })
  .strict();
export const absMetricsStateSchema = absMetricsSettingsSchema.extend({
  tokenConfigured: z.boolean(),
  servers: z.array(
    z.object({
      serverId: z.string(),
      lastSync: z.string().nullable(),
      error: z.string().nullable(),
      pending: z.boolean(),
    }),
  ),
});
export const absMetricSampleSchema = z.object({
  name: z.string(),
  help: z.string(),
  value: z.number().finite(),
  labels: z.record(z.string(), z.string()).optional(),
});
export const absMetricsDataQuerySchema = z
  .object({
    serverId: z.string().min(1).optional(),
    userId: z.string().min(1).optional(),
  })
  .refine(
    (input) => !input.userId || Boolean(input.serverId),
    'Select a server for user statistics',
  );
export const absMetricsDataSchema = z.object({
  enabled: z.boolean(),
  servers: z.array(
    z.object({
      serverId: z.string(),
      name: z.string(),
      userErrors: z.array(z.object({ userId: z.string(), message: z.string() })).default([]),
      groups: z.array(
        z.object({
          name: z.enum(['server', 'libraries', 'profiles', 'users', 'activity']),
          lastSync: z.string().nullable(),
          error: z.boolean(),
          samples: z.array(absMetricSampleSchema),
        }),
      ),
    }),
  ),
});
const contract = initContract();
export const absMetricsContract = contract.router({
  absMetricsData: {
    method: 'GET',
    path: '/api/proxy/metrics/data',
    query: absMetricsDataQuerySchema,
    responses: { 200: absMetricsDataSchema },
  },
  absMetricsState: {
    method: 'GET',
    path: '/api/proxy/metrics',
    responses: { 200: absMetricsStateSchema },
  },
  saveAbsMetricsSettings: {
    method: 'PUT',
    path: '/api/proxy/metrics',
    body: absMetricsInputSchema,
    responses: { 200: absMetricsStateSchema, 422: z.object({ error: z.string() }) },
  },
  syncAbsMetrics: {
    method: 'POST',
    path: '/api/proxy/metrics/sync',
    body: contract.noBody(),
    responses: { 202: z.object({ queued: z.boolean() }) },
  },
});
