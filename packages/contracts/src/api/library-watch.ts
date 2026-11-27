import { scanSettingsSchema } from './scan-settings.js';
import { z } from 'zod';

export const libraryWatchInputSchema = z.object({
  ...scanSettingsSchema.shape,
  serverId: z.string().min(1),
  libraryId: z.string().min(1),
  enabled: z.boolean().default(false),
  transferUserData: z.boolean().default(false),
});
export const libraryWatchUpdateSchema = libraryWatchInputSchema
  .pick({
    enabled: true,
    transferUserData: true,
  })
  .extend({
    scanIntervalMinutes: scanSettingsSchema.shape.scanIntervalMinutes.removeDefault().optional(),
    scanMode: scanSettingsSchema.shape.scanMode.removeDefault().optional(),
  });
export const libraryWatchSchema = libraryWatchInputSchema.extend({
  id: z.string(),
  libraryName: z.string(),
  createdAt: z.string(),
  lastScanAt: z.string().nullable(),
  lastError: z.string().nullable(),
  status: z.enum(['idle', 'queued', 'scanning', 'failed']),
  ambiguousCount: z.number().int().nonnegative(),
});
export const watchProgressSchema = z
  .object({
    libraryItemId: z.string().nullable(),
    episodeId: z.string().nullable().optional(),
    duration: z.number().nonnegative().nullable(),
    currentTime: z.number().nonnegative().nullable(),
    progress: z.number().min(0).max(1),
    isFinished: z.boolean(),
    startedAt: z.number().nullable().optional(),
    finishedAt: z.number().nullable().optional(),
    lastUpdate: z.number().nullable().optional(),
    hideFromContinueListening: z.boolean().optional(),
    ebookLocation: z.string().nullable().optional(),
    ebookProgress: z.number().min(0).max(1).nullable().optional(),
  })
  .passthrough();
export const watchSessionSchema = z
  .object({
    id: z.string().min(1),
    userId: z.string().min(1),
    libraryItemId: z.string().nullable(),
    episodeId: z.string().nullable().optional(),
    duration: z.number().nonnegative(),
    currentTime: z.number().nonnegative(),
    startTime: z.number().nonnegative(),
    timeListening: z.number().nonnegative().nullable(),
    startedAt: z.number(),
    updatedAt: z.number(),
  })
  .passthrough();
export const watchUserStateSchema = z.object({
  userId: z.string(),
  username: z.string(),
  progress: watchProgressSchema.nullable(),
  targetProgress: watchProgressSchema.nullable(),
  sessions: z.array(watchSessionSchema),
  completedSessionIds: z.array(z.string()),
  status: z.enum(['pending', 'completed', 'skipped']),
  message: z.string().nullable(),
});
export const watchMoveSchema = z.object({
  id: z.string(),
  watcherId: z.string(),
  sourceId: z.string(),
  targetId: z.string(),
  targetPresenceAt: z.string().nullable(),
  sourceLibraryId: z.string(),
  targetLibraryId: z.string(),
  sourceLibraryName: z.string(),
  targetLibraryName: z.string(),
  title: z.string(),
  status: z.enum(['detected', 'pending', 'partial', 'completed', 'failed']),
  users: z.array(watchUserStateSchema),
  error: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
