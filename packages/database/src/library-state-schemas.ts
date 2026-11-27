import { z } from 'zod';
import { normalizedLibraryItemSchema } from '@abs-toolbox/contracts/domain';
import { watchBookSchema } from '@abs-toolbox/automation/library-watch';

const audioFileSchema = watchBookSchema.shape.media.shape.audioFiles.element.strip();
export const storedWatchBookSchema = watchBookSchema.strip().extend({
  media: watchBookSchema.shape.media.strip().extend({
    metadata: watchBookSchema.shape.media.shape.metadata.strip(),
    audioFiles: z.array(audioFileSchema).min(1),
  }),
});
export const libraryStateItemSchema = z
  .object({
    id: z.string().min(1),
    libraryId: z.string().min(1),
    title: z.string().min(1),
    missing: z.boolean().nullable(),
    removed: z.boolean(),
    restoredAt: z.string().nullable(),
    normalized: normalizedLibraryItemSchema.nullable(),
    book: storedWatchBookSchema.nullable(),
  })
  .refine(
    (item) =>
      !item.book ||
      (item.book.id === item.id &&
        item.book.libraryId === item.libraryId &&
        item.book.isMissing === item.missing &&
        libraryTitleKey(item.book.media.metadata.title) === libraryTitleKey(item.title)),
    'Cached book fingerprint must identify the same item and missing state',
  )
  .refine(
    (item) =>
      !item.normalized ||
      (item.normalized.id === item.id && item.normalized.libraryId === item.libraryId),
    'Cached rule metadata must identify the same item',
  );
export function libraryTitleKey(title: string): string {
  return title.normalize('NFC').trim().toLocaleLowerCase('en-US').replace(/\s+/g, ' ');
}
