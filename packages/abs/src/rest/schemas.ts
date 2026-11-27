import { z } from 'zod';

const namedEntitySchema = z.object({ id: z.string().min(1), name: z.string() }).passthrough();

export const currentUserSchema = z
  .object({ id: z.string().min(1), username: z.string().optional(), type: z.string() })
  .passthrough();

export const usersSchema = z.object({
  users: z.array(currentUserSchema),
});

export const librariesSchema = z.object({
  libraries: z.array(namedEntitySchema),
});

export const apiKeySchema = z.object({
  apiKey: z.object({ id: z.string().min(1), apiKey: z.string().min(1) }),
});

export const mediaProgressSchema = z.object({
  mediaProgress: z.array(
    z
      .object({
        libraryItemId: z.string().nullable(),
        episodeId: z.string().nullable(),
        progress: z.number().min(0).max(1),
        currentTime: z.number().nullable(),
        duration: z.number().nullable(),
        isFinished: z.boolean(),
        lastUpdate: z.number().nullable().optional(),
      })
      .passthrough(),
  ),
});

export const tasksSchema = z.object({
  tasks: z.array(
    z
      .object({
        action: z.string().nullable().optional(),
        data: z.object({ libraryItemId: z.string().optional() }).passthrough().default({}),
      })
      .passthrough(),
  ),
});

export const openSessionsSchema = z.object({
  sessions: z.array(z.object({ id: z.string().min(1), userId: z.string().min(1) }).passthrough()),
});

export const bookSearchSchema = z.object({
  book: z.array(z.object({ libraryItem: z.unknown() }).passthrough()).optional(),
});

export const libraryFilterDataSchema = z.object({
  authors: z.array(namedEntitySchema),
  series: z.array(namedEntitySchema),
  genres: z.array(z.string()),
  tags: z.array(z.string()),
  narrators: z.array(z.string()),
  publishers: z.array(z.string()),
  languages: z.array(z.string()),
  publishedDecades: z.array(z.string()),
});

export const libraryItemSummarySchema = z
  .object({
    id: z.string().min(1),
    libraryId: z.string().nullable(),
  })
  .passthrough();

export const libraryItemsPageSchema = z.object({
  results: z.array(libraryItemSummarySchema),
  total: z.number().int().nonnegative(),
});

export const libraryItemSchema = z
  .object({
    id: z.string().min(1),
    libraryId: z.string().nullable(),
    mediaType: z.string(),
    isMissing: z.boolean().optional(),
    isInvalid: z.boolean().optional(),
    media: z
      .object({
        audioFiles: z
          .array(
            z
              .object({
                codec: z.string().nullable().optional(),
                bitRate: z.number().nullable().optional(),
                channels: z.number().nullable().optional(),
              })
              .passthrough(),
          )
          .optional(),
      })
      .passthrough(),
  })
  .passthrough();

export const collectionSchema = z.object({
  id: z.string().min(1),
  books: z.array(z.object({ id: z.string().min(1) })).optional(),
});
