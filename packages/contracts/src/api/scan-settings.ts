import { z } from 'zod';

export const scanModeSchema = z.enum(['manual', 'on-boot', 'on-reconnect', 'interval']);
export const scanSettingsSchema = z.object({
  scanMode: scanModeSchema.default('manual'),
  scanIntervalMinutes: z.number().int().min(1).max(10080).default(60),
});
