import { z } from 'zod';
import type {
  AbsEventDefinition,
  KnownAbsEventName,
  AbsConnectionIdentity,
  AbsEventEnvelope,
} from './types.js';
export type {
  AbsEventAudience,
  CanonicalConnection,
  KnownAbsEventName,
  AbsConnectionIdentity,
  AbsEventEnvelope,
} from './types.js';

import {
  libraryItemPayloadSchema as libraryItemSchema,
  userPayloadSchema as userSchema,
  collectionPayloadSchema as namedCollectionSchema,
  playlistPayloadSchema as playlistSchema,
  sessionPayloadSchema,
  mediaProgressPayloadSchema,
  taskPayloadSchema as taskSchema,
  authorPayloadSchema,
  seriesPayloadSchema,
  libraryPayloadSchema,
  episodePayloadSchema,
  downloadPayloadSchema,
  feedPayloadSchema,
  sharePayloadSchema,
  notificationSettingsPayloadSchema,
  streamPayloadSchema,
} from './payload-schemas.js';

export const userStreamSchema = z
  .object({
    id: z.string().min(1),
    username: z.string().optional(),
    type: z.string().optional(),
    lastSeen: z.number().nullish(),
    createdAt: z.number().optional(),
    connections: z.number().optional(),
    session: sessionPayloadSchema.nullable(),
  })
  .passthrough();
export const progressSchema = z
  .object({
    sessionId: z.string().nullable().optional(),
    deviceDescription: z.string().nullable().optional(),
    data: mediaProgressPayloadSchema.extend({
      userId: z.string().min(1),
      libraryItemId: z.string().nullable(),
      progress: z.number().min(0).max(1),
      isFinished: z.boolean(),
      lastUpdate: z.number().int().nonnegative().max(8.64e15).optional(),
    }),
  })
  .passthrough();

export const absCompatibilityEventNames: readonly string[] = [
  'scan_start',
  'scan_complete',
  'authors_added',
  'multiple_series_added',
  'audio_metadata_started',
  'audio_metadata_finished',
  'audiofile_metadata_started',
  'audiofile_metadata_finished',
  'episode_download_queue_updated',
  'daily_logs',
];

function defineAbsEvents<TName extends string>(
  registry: Record<TName, AbsEventDefinition>,
): Record<TName, AbsEventDefinition> {
  return registry;
}

export const absEventRegistry = defineAbsEvents({
  user_session_closed: { audience: 'user', canonicalConnection: 'user', schema: z.string().min(1) },
  item_added: {
    audience: 'library-access',
    canonicalConnection: 'admin',
    schema: libraryItemSchema,
  },
  item_updated: {
    audience: 'library-access',
    canonicalConnection: 'admin',
    schema: libraryItemSchema,
  },
  item_removed: {
    audience: 'library-access',
    canonicalConnection: 'admin',
    schema: libraryItemSchema,
  },
  collection_added: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: namedCollectionSchema,
  },
  user_online: { audience: 'admin', canonicalConnection: 'admin', schema: userStreamSchema },
  user_offline: { audience: 'admin', canonicalConnection: 'admin', schema: userStreamSchema },
  collection_updated: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: namedCollectionSchema,
  },
  collection_removed: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: namedCollectionSchema,
  },
  user_added: { audience: 'admin', canonicalConnection: 'admin', schema: userSchema },
  user_updated: { audience: 'user', canonicalConnection: 'user', schema: userSchema },
  user_removed: { audience: 'admin', canonicalConnection: 'admin', schema: userSchema },
  user_stream_update: {
    audience: 'admin',
    canonicalConnection: 'admin',
    schema: userStreamSchema,
  },
  user_item_progress_updated: {
    audience: 'user',
    canonicalConnection: 'user',
    schema: progressSchema,
  },
  task_progress: {
    audience: 'admin',
    canonicalConnection: 'admin',
    schema: z
      .object({ libraryItemId: z.string().min(1), progress: z.number().min(0).max(100) })
      .passthrough(),
  },
  task_started: { audience: 'authenticated', canonicalConnection: 'admin', schema: taskSchema },
  task_finished: { audience: 'authenticated', canonicalConnection: 'admin', schema: taskSchema },
  items_added: {
    audience: 'library-access',
    canonicalConnection: 'admin',
    schema: z.array(libraryItemSchema),
  },
  items_updated: {
    audience: 'library-access',
    canonicalConnection: 'admin',
    schema: z.array(libraryItemSchema),
  },
  library_added: {
    audience: 'library-access',
    canonicalConnection: 'admin',
    schema: libraryPayloadSchema,
  },
  library_updated: {
    audience: 'library-access',
    canonicalConnection: 'admin',
    schema: libraryPayloadSchema,
  },
  library_removed: {
    audience: 'library-access',
    canonicalConnection: 'admin',
    schema: libraryPayloadSchema,
  },
  author_added: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: authorPayloadSchema,
  },
  author_updated: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: authorPayloadSchema,
  },
  author_removed: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: authorPayloadSchema,
  },
  series_added: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: seriesPayloadSchema,
  },
  series_updated: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: seriesPayloadSchema,
  },
  series_removed: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: seriesPayloadSchema,
  },
  custom_metadata_provider_added: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: z
      .object({
        id: z.string().min(1),
        name: z.string().optional(),
        mediaType: z.string().optional(),
        slug: z.string().optional(),
      })
      .passthrough(),
  },
  custom_metadata_provider_removed: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: z
      .object({
        id: z.string().min(1),
        name: z.string().optional(),
        mediaType: z.string().optional(),
        slug: z.string().optional(),
      })
      .passthrough(),
  },
  rss_feed_open: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: feedPayloadSchema,
  },
  rss_feed_closed: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: feedPayloadSchema,
  },
  authors_added: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: z.unknown(),
  },
  multiple_series_added: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: z.unknown(),
  },
  playlist_added: { audience: 'user', canonicalConnection: 'user', schema: playlistSchema },
  playlist_updated: { audience: 'user', canonicalConnection: 'user', schema: playlistSchema },
  playlist_removed: { audience: 'user', canonicalConnection: 'user', schema: playlistSchema },
  scan_start: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: z.unknown(),
  },
  scan_complete: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: z.unknown(),
  },
  batch_quickmatch_complete: {
    audience: 'socket',
    canonicalConnection: 'user',
    schema: z
      .object({ success: z.boolean(), updates: z.number(), unmatched: z.number() })
      .passthrough(),
  },
  track_started: {
    audience: 'admin',
    canonicalConnection: 'admin',
    schema: z.object({ libraryItemId: z.string().min(1), ino: z.string().min(1) }).passthrough(),
  },
  track_finished: {
    audience: 'admin',
    canonicalConnection: 'admin',
    schema: z.object({ libraryItemId: z.string().min(1), ino: z.string().min(1) }).passthrough(),
  },
  track_progress: {
    audience: 'admin',
    canonicalConnection: 'admin',
    schema: z
      .object({
        libraryItemId: z.string().min(1),
        ino: z.string().min(1),
        progress: z.number().min(0).max(100),
      })
      .passthrough(),
  },
  metadata_embed_queue_update: {
    audience: 'admin',
    canonicalConnection: 'admin',
    schema: z.object({ libraryItemId: z.string().min(1), queued: z.boolean() }).passthrough(),
  },
  episode_added: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: episodePayloadSchema,
  },
  episode_download_queued: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: downloadPayloadSchema,
  },
  episode_download_started: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: downloadPayloadSchema,
  },
  episode_download_finished: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: downloadPayloadSchema,
  },
  episode_download_queue_cleared: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: z.string().min(1),
  },
  episode_download_queue_updated: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: z.unknown(),
  },
  share_open: { audience: 'admin', canonicalConnection: 'admin', schema: sharePayloadSchema },
  share_closed: { audience: 'admin', canonicalConnection: 'admin', schema: sharePayloadSchema },
  audio_metadata_started: {
    audience: 'admin',
    canonicalConnection: 'admin',
    schema: z.unknown(),
  },
  audio_metadata_finished: {
    audience: 'admin',
    canonicalConnection: 'admin',
    schema: z.unknown(),
  },
  audiofile_metadata_started: {
    audience: 'admin',
    canonicalConnection: 'admin',
    schema: z.unknown(),
  },
  audiofile_metadata_finished: {
    audience: 'admin',
    canonicalConnection: 'admin',
    schema: z.unknown(),
  },
  notifications_updated: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: notificationSettingsPayloadSchema,
  },
  'ereader-devices-updated': {
    audience: 'user',
    canonicalConnection: 'admin',
    schema: z
      .object({
        ereaderDevices: z
          .array(z.object({ name: z.string(), email: z.string() }).passthrough())
          .optional(),
      })
      .passthrough(),
  },
  authors_num_books_updated: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: z
      .object({
        libraryId: z.string().optional(),
        authors: z
          .array(z.object({ id: z.string(), numBooks: z.number() }).passthrough())
          .optional(),
      })
      .passthrough(),
  },
  backup_applied: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: z.union([z.undefined(), z.null()]),
  },
  pong: {
    audience: 'socket',
    canonicalConnection: 'admin',
    schema: z.union([z.undefined(), z.null()]),
  },
  invalid_token: {
    audience: 'socket',
    canonicalConnection: 'admin',
    schema: z.union([z.undefined(), z.null()]),
  },
  admin_message: { audience: 'authenticated', canonicalConnection: 'admin', schema: z.string() },
  init: {
    audience: 'socket',
    canonicalConnection: 'admin',
    schema: z
      .object({
        userId: z.string().min(1),
        username: z.string(),
        usersOnline: z.array(userStreamSchema).optional(),
      })
      .passthrough(),
  },
  auth_failed: {
    audience: 'socket',
    canonicalConnection: 'admin',
    schema: z.object({ message: z.string() }).passthrough(),
  },
  log: {
    audience: 'admin',
    canonicalConnection: 'admin',
    schema: z
      .object({
        timestamp: z.string(),
        source: z.string().optional(),
        message: z.string(),
        level: z.number(),
        levelName: z.string(),
      })
      .passthrough(),
  },
  daily_logs: {
    audience: 'admin',
    canonicalConnection: 'admin',
    schema: z.unknown(),
  },
  stream_open: { audience: 'socket', canonicalConnection: 'user', schema: streamPayloadSchema },
  stream_closed: { audience: 'socket', canonicalConnection: 'user', schema: z.string().min(1) },
  stream_progress: {
    audience: 'socket',
    canonicalConnection: 'user',
    schema: z
      .object({
        stream: z.string().min(1),
        percent: z.string().optional(),
        chunks: z.array(z.union([z.number(), z.array(z.number())])).optional(),
        numSegments: z.number().optional(),
      })
      .passthrough(),
  },
  stream_ready: {
    audience: 'socket',
    canonicalConnection: 'user',
    schema: z.union([z.undefined(), z.null()]),
  },
  stream_reset: {
    audience: 'authenticated',
    canonicalConnection: 'admin',
    schema: z.object({ streamId: z.string().min(1), startTime: z.number() }).passthrough(),
  },
  stream_error: {
    audience: 'socket',
    canonicalConnection: 'user',
    schema: z.object({ id: z.string().min(1), error: z.string() }).passthrough(),
  },
  cover_search_result: {
    audience: 'socket',
    canonicalConnection: 'user',
    schema: z
      .object({
        requestId: z.string().optional(),
        provider: z.string().optional(),
        covers: z.array(z.unknown()).optional(),
        total: z.number().optional(),
      })
      .passthrough(),
  },
  cover_search_complete: {
    audience: 'socket',
    canonicalConnection: 'user',
    schema: z.object({ requestId: z.string().optional() }).passthrough(),
  },
  cover_search_cancelled: {
    audience: 'socket',
    canonicalConnection: 'user',
    schema: z.object({ requestId: z.string().optional() }).passthrough(),
  },
  cover_search_provider_error: {
    audience: 'socket',
    canonicalConnection: 'user',
    schema: z
      .object({
        requestId: z.string().optional(),
        provider: z.string().optional(),
        error: z.string().optional(),
      })
      .passthrough(),
  },
  cover_search_error: {
    audience: 'socket',
    canonicalConnection: 'user',
    schema: z
      .object({ requestId: z.string().optional(), error: z.string().optional() })
      .passthrough(),
  },
});

export function routeAbsPacket(
  serverId: string,
  connection: AbsConnectionIdentity,
  eventName: string,
  payload: unknown,
): AbsEventEnvelope | null {
  const base = { id: crypto.randomUUID(), serverId, connection, eventName, receivedAt: new Date() };
  const definition = Object.hasOwn(absEventRegistry, eventName)
    ? absEventRegistry[eventName as KnownAbsEventName]
    : undefined;
  if (!definition) {
    return { ...base, validation: 'unknown', audience: null, payload };
  }
  if (
    definition.canonicalConnection !== connection.kind &&
    definition.audience !== 'socket' &&
    definition.audience !== 'user' &&
    eventName !== 'user_updated'
  ) {
    return null;
  }
  const parsed = definition.schema.safeParse(payload);
  if (!parsed.success) {
    return {
      ...base,
      validation: 'invalid',
      audience: definition.audience,
      payload,
      issues: parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
    };
  }
  if (
    eventName === 'user_updated' &&
    connection.kind === 'user' &&
    userSchema.parse(parsed.data).id !== connection.userId
  ) {
    return {
      ...base,
      validation: 'invalid',
      audience: definition.audience,
      payload,
      issues: ['User update does not match authenticated socket'],
    };
  }
  if (eventName === 'user_item_progress_updated') {
    const progress = progressSchema.parse(parsed.data);

    if (progress.data.userId !== connection.userId) {
      return {
        ...base,
        validation: 'invalid',
        audience: definition.audience,
        payload,
        issues: ['userId does not match authenticated socket'],
      };
    }
  }
  return { ...base, validation: 'valid', audience: definition.audience, payload: parsed.data };
}
