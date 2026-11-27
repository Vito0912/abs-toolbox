import type { WatchBook } from '@abs-toolbox/automation/library-watch';
import { libraryTitleKey } from '@abs-toolbox/database';
import type { LibraryStateService } from '../library-state/service.js';

export async function readWatchBooks(
  state: LibraryStateService,
  serverId: string,
  titleKey?: string,
) {
  const unresolved = await state.repository.unresolved(serverId);
  if (unresolved.length) return { books: [], incompleteCount: unresolved.length };
  const items = await state.repository.items(serverId, titleKey);
  const missingTitles = new Set(
    items.filter((item) => item.missing === true).map((item) => libraryTitleKey(item.title)),
  );
  const books: WatchBook[] = [];
  const incompleteTitles = new Set<string>();
  for (const item of items) {
    const title = libraryTitleKey(item.title);
    if (!missingTitles.has(title)) continue;
    if (!item.book && !item.removed) await state.refreshItem(serverId, item.id);
    const current = await state.repository.get(serverId, item.id);
    if (current?.book && current.missing !== null) books.push(current.book);
    else incompleteTitles.add(title);
  }
  return {
    books: books.filter(
      (book) => !incompleteTitles.has(libraryTitleKey(book.media.metadata.title)),
    ),
    incompleteCount: incompleteTitles.size,
  };
}
