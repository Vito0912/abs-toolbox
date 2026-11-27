import { z } from 'zod';
import type { NormalizedLibraryItem } from '@abs-toolbox/contracts/domain';

const nameSchema = z.object({ name: z.string(), id: z.string().optional() }).passthrough();
const seriesSchema = z.object({ name: z.string(), id: z.string().optional() }).passthrough();
const rawItemSchema = z
  .object({
    id: z.string().min(1),
    libraryId: z.string().min(1),
    addedAt: z.number().optional(),
    mediaType: z.string().optional(),
    media: z
      .object({
        metadata: z
          .object({
            title: z.string().nullish(),
            authorName: z.string().nullish(),
            author: z.string().nullish(),
            authors: z.array(nameSchema).nullish(),
            narratorName: z.string().nullish(),
            narrators: z.array(z.string()).nullish(),
            genres: z.array(z.string()).nullish(),
            seriesName: z.string().nullish(),
            series: z
              .union([z.array(seriesSchema), seriesSchema])
              .nullish()
              .transform((value) => (value ? (Array.isArray(value) ? value : [value]) : value)),
            publisher: z.string().nullish(),
            language: z.string().nullish(),
            publishedYear: z.string().nullish(),
          })
          .passthrough()
          .optional(),
        tags: z.array(z.string()).optional(),
      })
      .passthrough()
      .nullish(),
  })
  .passthrough();

export function normalizeLibraryItem(value: unknown): NormalizedLibraryItem | null {
  const parsed = rawItemSchema.safeParse(value);
  if (!parsed.success || parsed.data.mediaType === 'podcast') {
    return null;
  }
  const raw = parsed.data;
  const metadata = raw.media?.metadata;
  const year =
    metadata?.publishedYear && /^\d{4}$/.test(metadata.publishedYear)
      ? Number(metadata.publishedYear)
      : null;
  return {
    id: raw.id,
    libraryId: raw.libraryId,
    title: metadata?.title ?? raw.id,
    authors:
      metadata?.authors?.map((author) => author.name) ??
      (metadata?.authorName || metadata?.author
        ? [metadata.authorName ?? metadata.author ?? '']
        : []),
    ...(metadata?.authors?.every((author) => !!author.id)
      ? { authorIds: metadata.authors.map((author) => author.id!) }
      : {}),
    ...(metadata?.series === null || metadata?.series?.every((series) => !!series.id)
      ? { seriesIds: metadata.series?.map((series) => series.id!) ?? [] }
      : {}),
    narrators:
      metadata?.narrators ??
      (metadata?.narratorName ? metadata.narratorName.split(',').map((name) => name.trim()) : []),
    genres: metadata?.genres ?? [],
    tags: raw.media?.tags ?? [],
    series:
      metadata?.series?.map((series) => series.name) ??
      (metadata?.seriesName ? [metadata.seriesName] : []),
    publisher: metadata?.publisher ?? null,
    language: metadata?.language ?? null,
    publishedYear: year,
    addedAt: raw.addedAt ? new Date(raw.addedAt).toISOString() : null,
  };
}
