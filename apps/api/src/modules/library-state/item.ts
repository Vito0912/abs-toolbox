import { z } from 'zod';
import { normalizeLibraryItem } from '@abs-toolbox/abs/normalization';
import {
  libraryStateItemSchema,
  storedWatchBookSchema,
  libraryTitleKey,
} from '@abs-toolbox/database';
import type { LibraryStateItem } from '@abs-toolbox/database';

const summarySchema = z.object({
  id: z.string().min(1),
  libraryId: z.string().min(1),
  mediaType: z.string().optional(),
  isMissing: z.boolean().optional(),
  media: z.object({ metadata: z.object({ title: z.string().min(1) }) }),
});
export function stateItem(
  raw: unknown,
  previous: LibraryStateItem | null = null,
): LibraryStateItem | null {
  const summary = summarySchema.safeParse(raw);
  if (!summary.success || summary.data.mediaType === 'podcast') {
    return null;
  }
  const item = summary.data;
  const full = storedWatchBookSchema.safeParse(raw);
  const book = full.success
    ? full.data
    : item.isMissing &&
        previous?.book &&
        previous.libraryId === item.libraryId &&
        libraryTitleKey(previous.title) === libraryTitleKey(item.media.metadata.title)
      ? { ...previous.book, isMissing: true }
      : null;
  return libraryStateItemSchema.parse({
    id: item.id,
    libraryId: item.libraryId,
    title: item.media.metadata.title,
    missing: item.isMissing ?? null,
    removed: false,
    restoredAt:
      item.isMissing === false && previous && (previous.missing === true || previous.removed)
        ? new Date().toISOString()
        : (previous?.restoredAt ?? null),
    normalized: normalizeLibraryItem(raw),
    book,
  });
}
