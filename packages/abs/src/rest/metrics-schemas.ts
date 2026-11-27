import { normalizeListeningDays, normalizeListeningWeekdays } from './metrics-normalization.js';
import { z } from 'zod';

const number = z.number().finite().nonnegative();
const optionalPosition = z
  .number()
  .finite()
  .transform((value) => (value < 0 ? null : value))
  .nullish();
const metadataSchema = z.object({
  title: z.string().nullish(),
  authorName: z.string().nullish(),
  author: z.string().nullish(),
  authors: z.array(z.object({ id: z.string().nullish(), name: z.string() })).optional(),
  narrators: z.array(z.string()).optional(),
  genres: z.array(z.string()).optional(),
});
export const metricsProgressSchema = z.object({
  libraryItemId: z.string().nullish(),
  episodeId: z.string().nullish(),
  isFinished: z.boolean(),
  progress: number.max(1).nullish(),
  currentTime: number.nullish(),
  duration: number.nullish(),
  ebookProgress: number.max(1).nullish(),
  startedAt: number.nullish(),
  finishedAt: number.nullish(),
  lastUpdate: number.nullish(),
  hideFromContinueListening: z.boolean().optional(),
  displayTitle: z.string().nullish(),
  displaySubtitle: z.string().nullish(),
});
export const metricsUserSchema = z.object({
  id: z.string().min(1),
  username: z.string().optional(),
  type: z.string(),
  lastSeen: number.nullish(),
  createdAt: number.optional(),
  isActive: z.boolean().optional(),
  isLocked: z.boolean().optional(),
  mediaProgress: z.array(metricsProgressSchema).optional(),
  bookmarks: z.array(z.unknown()).optional(),
});
export const metricsSessionSchema = z.object({
  id: z.string(),
  userId: z.string().nullable(),
  libraryId: z.string().nullish(),
  libraryItemId: z.string().nullish(),
  episodeId: z.string().nullish(),
  mediaType: z.string().nullish(),
  displayTitle: z.string().nullish(),
  mediaMetadata: metadataSchema.nullish(),
  startedAt: number.nullish(),
  updatedAt: number.nullish(),
  timeListening: z
    .union([
      number,
      z
        .string()
        .regex(/^\d+(?:\.\d+)?$/)
        .transform(Number),
    ])
    .nullish(),
  duration: number.nullish(),
  currentTime: optionalPosition,
  startTime: optionalPosition,
  playMethod: z.union([z.number().int(), z.string()]).nullish(),
  deviceInfo: z
    .object({
      clientName: z.string().nullish(),
      deviceName: z.string().nullish(),
      browserName: z.string().nullish(),
      osName: z.string().nullish(),
    })
    .nullish(),
});
export const metricsLibraryStatsSchema = z.object({
  totalItems: number,
  totalAuthors: number.optional(),
  totalGenres: number.optional(),
  totalDuration: number.nullish(),
  numAudioTrack: number.nullish(),
  numAudioTracks: number.nullish(),
  totalSize: number.nullish(),
  totalEpisodes: number.optional(),
  largestItems: z
    .array(z.object({ id: z.string(), title: z.string().optional(), size: number.nullish() }))
    .optional(),
  longestItems: z
    .array(z.object({ id: z.string(), title: z.string().optional(), duration: number.nullish() }))
    .optional(),
  authorsWithCount: z
    .array(z.object({ id: z.string(), name: z.string(), count: number }))
    .optional(),
  genresWithCount: z.array(z.object({ genre: z.string(), count: number })).optional(),
});
export const metricsListeningStatsSchema = z.object({
  totalTime: number,
  numItems: number.optional(),
  today: number.optional(),
  items: z
    .record(
      z.string(),
      z.object({
        id: z.string().nullish(),
        timeListening: number.nullish(),
        mediaMetadata: metadataSchema.nullish(),
        lastUpdate: number.nullish(),
      }),
    )
    .optional(),
  days: z.record(z.string(), number).transform(normalizeListeningDays).optional(),
  dayOfWeek: z.record(z.string(), number).transform(normalizeListeningWeekdays).optional(),
  recentSessions: z.array(metricsSessionSchema).optional(),
});
export const metricsOnlineSchema = z.object({
  usersOnline: z.array(z.object({ id: z.string() })),
  openSessions: z.array(metricsSessionSchema),
});
export const metricsLatestSessionsSchema = z.object({
  total: number.int(),
  sessions: z.array(metricsSessionSchema),
});
const serverGroupSchema = z.object({
  totalSize: number,
  numItems: number.int(),
  numAudioFiles: number.int(),
});
export const metricsServerStatsSchema = z.object({
  books: serverGroupSchema,
  podcasts: serverGroupSchema,
  total: serverGroupSchema,
});
export const metricsYearStatsSchema = z.object({
  numListeningSessions: number,
  numBooksAdded: number,
  numAuthorsAdded: number,
  totalBooksAddedSize: number,
  totalBooksAddedDuration: number,
  totalBooksSize: number,
  totalBooksDuration: number,
  totalListeningTime: number,
  numBooks: number,
  topAuthors: z.array(z.object({ name: z.string(), time: number })).nullish(),
  topNarrators: z.array(z.object({ name: z.string(), time: number })).nullish(),
  topGenres: z.array(z.object({ genre: z.string(), time: number })).nullish(),
});
