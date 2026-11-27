import { z } from 'zod';
import type { WatchBook, BookMoveMatch } from './types.js';
export type { WatchBook, BookMoveMatch } from './types.js';

export const watchBookSchema = z
  .object({
    id: z.string().min(1),
    libraryId: z.string().min(1),
    mediaType: z.literal('book'),
    isMissing: z.boolean(),
    isInvalid: z.boolean().optional(),
    addedAt: z.number().optional(),
    media: z
      .object({
        id: z.string().min(1),
        metadata: z
          .object({
            title: z.string().min(1),
            authors: z
              .array(z.object({ id: z.string().optional(), name: z.string().min(1) }))
              .min(1),
            asin: z.string().nullable().optional(),
            isbn: z.string().nullable().optional(),
            narrators: z.array(z.string()).optional(),
            language: z.string().nullable().optional(),
          })
          .passthrough(),
        audioFiles: z
          .array(
            z
              .object({
                metadata: z.object({
                  filename: z.string().min(1),
                  size: z.number().int().positive(),
                }),
                duration: z.number().positive(),
              })
              .passthrough(),
          )
          .min(1),
      })
      .passthrough(),
  })
  .passthrough();

function normalized(value: string): string {
  return value.normalize('NFC').trim().toLocaleLowerCase('en-US').replace(/\s+/g, ' ');
}

function names(values: readonly string[]): string {
  return values.map(normalized).sort().join('\u0000');
}

export function matchesMovedBook(source: WatchBook, target: WatchBook): boolean {
  if (
    source.id === target.id ||
    !source.isMissing ||
    target.isMissing ||
    source.isInvalid ||
    target.isInvalid
  ) {
    return false;
  }
  const oldMetadata = source.media.metadata;
  const newMetadata = target.media.metadata;
  if (
    normalized(oldMetadata.title) !== normalized(newMetadata.title) ||
    names(oldMetadata.authors.map((author) => author.name)) !==
      names(newMetadata.authors.map((author) => author.name))
  ) {
    return false;
  }
  for (const key of ['asin', 'isbn', 'language'] as const) {
    if (
      oldMetadata[key] &&
      newMetadata[key] &&
      normalized(oldMetadata[key]) !== normalized(newMetadata[key])
    ) {
      return false;
    }
  }
  if (
    oldMetadata.narrators?.length &&
    newMetadata.narrators?.length &&
    names(oldMetadata.narrators) !== names(newMetadata.narrators)
  ) {
    return false;
  }
  const sortFiles = (book: WatchBook) =>
    [...book.media.audioFiles].sort((left, right) =>
      left.metadata.filename.localeCompare(right.metadata.filename),
    );
  const oldFiles = sortFiles(source);
  const newFiles = sortFiles(target);
  return (
    oldFiles.length === newFiles.length &&
    oldFiles.every((file, index) => {
      const other = newFiles[index];
      return (
        other &&
        file.metadata.filename === other.metadata.filename &&
        file.metadata.size === other.metadata.size &&
        Math.abs(file.duration - other.duration) <= 0.05
      );
    })
  );
}

export function findBookMoves(books: readonly WatchBook[]): {
  matches: BookMoveMatch[];
  ambiguousCount: number;
} {
  const missing = books.filter((book) => book.isMissing);
  const present = books.filter((book) => !book.isMissing);
  const edges = missing.flatMap((source) =>
    present
      .filter((target) => matchesMovedBook(source, target))
      .map((target) => ({ source, target })),
  );
  const matches = edges.filter(
    ({ source, target }) =>
      edges.filter((edge) => edge.source.id === source.id).length === 1 &&
      edges.filter((edge) => edge.target.id === target.id).length === 1,
  );
  return {
    matches,
    ambiguousCount: new Set(
      edges.filter((edge) => !matches.includes(edge)).map((edge) => edge.source.id),
    ).size,
  };
}
