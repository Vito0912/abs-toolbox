import {
  metricsUserSchema,
  metricsServerStatsSchema,
  metricsYearStatsSchema,
  metricsLibraryStatsSchema,
  metricsListeningStatsSchema,
  metricsOnlineSchema,
  metricsLatestSessionsSchema,
} from './metrics-schemas.js';
import { createHash } from 'node:crypto';
import { scanFetch, memoizeAbsScanRead } from './scan-cache.js';
export {
  scanFetch,
  withAbsScanCache,
  withoutAbsScanCache,
  hasAbsScanCache,
  memoizeAbsScanRead,
} from './scan-cache.js';
import { z as watchZ } from 'zod';
import { watchSessionSchema, watchProgressSchema } from '@abs-toolbox/contracts/api';
import type { WatchSession, WatchProgress } from '@abs-toolbox/contracts/api';
import { watchBookSchema } from '@abs-toolbox/automation/library-watch';
import { createClient } from './generated/client/index.js';
import {
  batchGetLibraryItems,
  addBatchToCollection,
  createCollection,
  getCollectionById,
  getCurrentUser,
  getLibraries,
  getLibraryFilterData,
  getLibraryItems,
  getLibraryItem,
  removeBatchFromCollection,
  updateCollection,
  embedAudioFileMetadata,
  getUsers,
  createApiKey,
  deleteApiKey,
  getMediaProgress,
  searchLibraryItems,
  getTasks,
  getOpenListeningSessions,
} from './generated/sdk.gen.js';
import type { z } from 'zod';
import type {
  AbsItemReadObserver,
  AbsAudioDetails,
  AbsEncodeOptions,
  GeneratedClient,
} from './types.js';
import type { AbsLibraryItemSummary, AbsMetricsSession } from './types.js';
export type { AbsMetricsSession, AbsMetricsUser, AbsMetricsListeningStats } from './types.js';
import type { AudioSource } from '@abs-toolbox/automation/converter';
import { normalizeLibraryItem } from '../normalization/index.js';
import {
  apiKeySchema,
  bookSearchSchema,
  collectionSchema,
  currentUserSchema,
  librariesSchema,
  libraryFilterDataSchema,
  libraryItemSchema,
  libraryItemsPageSchema,
  mediaProgressSchema,
  tasksSchema,
  openSessionsSchema,
  usersSchema,
} from './schemas.js';
export type { AbsLibraryItemSummary } from './types.js';
export type { AbsItemReadObserver, AbsEncodeOptions } from './types.js';

export class AbsRestError extends Error {
  constructor(
    readonly operation: string,
    readonly status: number,
  ) {
    super(`ABS ${operation} failed with HTTP ${status}`);
  }
}

export class AbsRestPayloadError extends Error {
  constructor(
    readonly operation: string,
    readonly issues: string[],
  ) {
    super(`ABS ${operation} returned invalid data: ${issues.join('; ')}`);
  }
}

function validated<TSchema extends z.ZodTypeAny>(
  operation: string,
  result: { data: unknown; response?: Response },
  schema: TSchema,
): z.infer<TSchema> {
  if (result.response && !result.response.ok) {
    throw new AbsRestError(operation, result.response.status);
  }

  if (result.data === undefined) {
    throw new AbsRestError(operation, result.response?.status ?? 0);
  }

  const parsed = schema.safeParse(result.data);
  if (!parsed.success) {
    throw new AbsRestPayloadError(
      operation,
      parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
    );
  }

  return parsed.data;
}

function mutationSucceeded(operation: string, response: Response | undefined): void {
  if (!response?.ok) {
    throw new AbsRestError(operation, response?.status ?? 0);
  }
}

export class AbsRestClient {
  private readonly client: GeneratedClient;
  readonly scanIdentity: string;

  constructor(
    baseUrl: string,
    apiToken: string,
    private readonly requestSignal?: AbortSignal,
    private readonly itemObserver?: AbsItemReadObserver,
  ) {
    this.scanIdentity = createHash('sha256')
      .update(baseUrl)
      .update('\0')
      .update(apiToken)
      .digest('hex');
    this.client = createClient({
      fetch: scanFetch,
      ...(requestSignal ? { signal: requestSignal } : {}),
      baseUrl: baseUrl.replace(/\/$/, ''),
      headers: { Authorization: `Bearer ${apiToken}` },
    });
  }

  async watchBook(itemId: string) {
    const revision = await this.itemObserver?.revision();
    const result = await getLibraryItem({
      client: this.client,
      path: { id: itemId },
      query: { expanded: '1', include: 'authors,series' },
    });
    if (!result.response?.ok) {
      throw new AbsRestError('watch book', result.response?.status ?? 0);
    }
    if (revision !== undefined) await this.itemObserver?.observe(result.data, revision);
    const parsed = watchBookSchema.safeParse(result.data);
    return parsed.success ? parsed.data : null;
  }

  async userProgress(userId: string): Promise<WatchProgress[]> {
    return validated(
      'user progress',
      await this.client.get({ url: '/api/users/{id}', path: { id: userId } }),
      watchZ.object({ mediaProgress: watchZ.array(watchProgressSchema) }),
    ).mediaProgress;
  }

  async listeningSessions(userId?: string): Promise<WatchSession[]> {
    const sessions: WatchSession[] = [];
    for (let page = 0; ; page += 1) {
      const result = validated(
        'listening sessions',
        await this.client.get({
          url: '/api/sessions',
          query: {
            page,
            itemsPerPage: 100,
            sort: 'createdAt',
            desc: '0',
            ...(userId ? { user: userId } : {}),
          },
        }),
        watchZ.object({
          total: watchZ.number().int().nonnegative(),
          sessions: watchZ.array(watchSessionSchema),
        }),
      );
      sessions.push(...result.sessions);
      if (sessions.length >= result.total) {
        return sessions;
      }
      if (result.sessions.length === 0) {
        throw new AbsRestPayloadError('listening sessions', ['pagination ended before total']);
      }
    }
  }

  async importListeningSession(session: WatchSession): Promise<void> {
    mutationSucceeded(
      'import listening session',
      (await this.client.post({ url: '/api/session/local', body: session, parseAs: 'text' }))
        .response,
    );
  }

  async deleteListeningSession(sessionId: string): Promise<void> {
    const result = await this.client.delete({
      url: '/api/sessions/{id}',
      path: { id: sessionId },
      parseAs: 'text',
    });
    if (result.response?.status !== 404) {
      mutationSucceeded('delete listening session', result.response);
    }
  }

  async writeProgress(itemId: string, input: WatchProgress): Promise<void> {
    const progress = watchProgressSchema.parse(input);
    const body = {
      duration: progress.duration,
      currentTime: progress.currentTime,
      progress: progress.progress,
      isFinished: progress.isFinished,
      startedAt: progress.startedAt,
      createdAt: progress.startedAt,
      lastUpdate: Date.now(),
      markAsFinishedPercentComplete: 100,
      ebookLocation: progress['ebookLocation'],
      ebookProgress: progress['ebookProgress'],
      finishedAt: progress.finishedAt,
      hideFromContinueListening: progress.hideFromContinueListening,
    };
    mutationSucceeded(
      'write progress',
      (
        await this.client.patch({
          url: '/api/me/progress/{id}',
          path: { id: itemId },
          body,
          parseAs: 'text',
        })
      ).response,
    );
  }

  private metricsSignal(): AbortSignal {
    const timeout = AbortSignal.timeout(30_000);
    return this.requestSignal ? AbortSignal.any([this.requestSignal, timeout]) : timeout;
  }

  async metricsUsers() {
    return validated(
      'metrics users',
      await getUsers({ client: this.client, signal: this.metricsSignal() }),
      watchZ.object({ users: watchZ.array(metricsUserSchema) }),
    ).users;
  }

  async metricsUser(userId: string) {
    return validated(
      'metrics user details',
      await this.client.get({
        url: '/api/users/{id}',
        path: { id: userId },
        signal: this.metricsSignal(),
      }),
      metricsUserSchema,
    );
  }

  async metricsServerStats() {
    const result = await this.client.get({
      url: '/api/stats/server',
      signal: this.metricsSignal(),
    });
    if (result.response?.status === 404 || result.response?.status === 405) {
      return null;
    }
    return validated('server stats', result, metricsServerStatsSchema);
  }

  async metricsYearStats(year: number) {
    const result = await this.client.get({
      url: '/api/stats/year/{year}',
      path: { year },
      signal: this.metricsSignal(),
    });
    if (result.response?.status === 404 || result.response?.status === 405) {
      return null;
    }
    return validated('annual server stats', result, metricsYearStatsSchema);
  }

  async metricsSessionHistory(
    userId: string,
    previous?: AbsMetricsSession[],
  ): Promise<AbsMetricsSession[]> {
    const existing = new Map(previous?.map((session) => [session.id, session]));
    const scanned = new Map<string, AbsMetricsSession>();
    const merged = new Map(existing);

    for (let page = 0; ; page += 1) {
      const result = validated(
        'user session history',
        await this.client.get({
          url: '/api/users/{id}/listening-sessions',
          path: { id: userId },
          query: { itemsPerPage: 100, page },
          signal: this.metricsSignal(),
        }),
        metricsLatestSessionsSchema,
      );
      const before = scanned.size;
      let reachedKnownSession = false;
      for (const session of result.sessions) {
        if (session.userId !== userId) {
          throw new AbsRestPayloadError('user session history', ['unexpected session user']);
        }
        const known = existing.get(session.id);
        if (known?.updatedAt != null && known.updatedAt === session.updatedAt) {
          reachedKnownSession = true;
        }
        scanned.set(session.id, session);
        merged.set(session.id, session);
      }
      if (scanned.size >= result.total) {
        return [...scanned.values()].sort(
          (first, second) => (second.updatedAt ?? 0) - (first.updatedAt ?? 0),
        );
      }
      if (previous && reachedKnownSession && merged.size === result.total) {
        return [...merged.values()].sort(
          (first, second) => (second.updatedAt ?? 0) - (first.updatedAt ?? 0),
        );
      }
      if (scanned.size === before) {
        throw new AbsRestPayloadError('user session history', ['pagination ended before total']);
      }
    }
  }

  async metricsOnline() {
    return validated(
      'online users',
      await this.client.get({
        signal: this.metricsSignal(),
        url: '/api/users/online',
      }),
      metricsOnlineSchema,
    );
  }

  async metricsLibraryStats(libraryId: string) {
    return validated(
      'library stats',
      await this.client.get({
        signal: this.metricsSignal(),
        url: '/api/libraries/{id}/stats',
        path: { id: libraryId },
      }),
      metricsLibraryStatsSchema,
    );
  }

  async metricsUserListening(userId: string) {
    const stats = validated(
      'listening stats',
      await this.client.get({
        signal: this.metricsSignal(),
        url: '/api/users/{id}/listening-stats',
        path: { id: userId },
      }),
      metricsListeningStatsSchema,
    );
    return stats;
  }

  async currentUser() {
    return validated(
      'current user',
      await getCurrentUser({ client: this.client }),
      currentUserSchema,
    );
  }

  async verifyAdmin() {
    const user = await this.currentUser();
    if (user.type !== 'admin' && user.type !== 'root') {
      throw new Error('The main ABS credential must belong to an admin or root user');
    }
    return user;
  }

  async users() {
    return validated('users', await getUsers({ client: this.client }), usersSchema).users;
  }

  async createUserApiKey(userId: string, name: string): Promise<{ id: string; token: string }> {
    const result = validated(
      'create API key',
      await createApiKey({ client: this.client, body: { userId, name, isActive: true } }),
      apiKeySchema,
    );
    return { id: result.apiKey.id, token: result.apiKey.apiKey };
  }

  async deleteUserApiKey(keyId: string): Promise<void> {
    const result = await deleteApiKey({ client: this.client, path: { id: keyId } });
    if (
      result.response?.status !== 200 &&
      result.response?.status !== 204 &&
      result.response?.status !== 404
    ) {
      throw new AbsRestError('delete API key', result.response?.status ?? 0);
    }
  }

  async mediaProgress() {
    return validated(
      'media progress',
      await getMediaProgress({ client: this.client }),
      mediaProgressSchema,
    ).mediaProgress;
  }

  async activeTasks() {
    return validated('tasks', await getTasks({ client: this.client }), tasksSchema).tasks;
  }

  async openSessions() {
    return validated(
      'open listening sessions',
      await getOpenListeningSessions({ client: this.client }),
      openSessionsSchema,
    ).sessions;
  }

  async searchBooks(libraryId: string, query: string): Promise<{ id: string; title: string }[]> {
    if (!query.trim()) {
      return [];
    }

    const result = validated(
      'search library',
      await searchLibraryItems({
        client: this.client,
        path: { id: libraryId },
        query: { q: query, limit: 20 },
      }),
      bookSearchSchema,
    );

    return (result.book ?? []).flatMap((match) => {
      const item = normalizeLibraryItem(match.libraryItem);
      return item ? [{ id: item.id, title: item.title }] : [];
    });
  }

  async libraries() {
    return validated('libraries', await getLibraries({ client: this.client }), librariesSchema);
  }

  async libraryFilterData(libraryId: string) {
    return validated(
      'library filter data',
      await getLibraryFilterData({ client: this.client, path: { id: libraryId } }),
      libraryFilterDataSchema,
    );
  }

  async *libraryItems(libraryId: string, filter?: string): AsyncGenerator<AbsLibraryItemSummary> {
    const revision = this.itemObserver
      ? await memoizeAbsScanRead(`item-observation:${this.scanIdentity}`, () =>
          this.itemObserver!.revision(),
        )
      : undefined;
    let page = 0;
    const limit = 100;
    while (true) {
      const metadata = { include: ['authors,series'], collapseseries: '0' as const };
      const query = filter ? { ...metadata, filter, page, limit } : { ...metadata, page, limit };
      const data = validated(
        'library items',
        await getLibraryItems({ client: this.client, path: { id: libraryId }, query }),
        libraryItemsPageSchema,
      );
      for (const item of data.results) {
        if (item.libraryId !== libraryId)
          throw new AbsRestPayloadError('library items', ['unexpected library']);
        if (revision !== undefined) await this.itemObserver?.observe(item, revision);
        yield item;
      }
      if (data.results.length === 0 || (page + 1) * limit >= data.total) {
        return;
      }
      page += 1;
    }
  }

  async libraryItem(itemId: string) {
    const revision = await this.itemObserver?.revision();
    const item = validated(
      'library item',
      await getLibraryItem({
        client: this.client,
        path: { id: itemId },
        query: { expanded: '1', include: 'authors,series' },
      }),
      libraryItemSchema,
    );
    if (item.id !== itemId) throw new AbsRestPayloadError('library item', ['unexpected item ID']);
    if (revision !== undefined) await this.itemObserver?.observe(item, revision);
    return item;
  }

  async batchLibraryItems(itemIds: string[]) {
    if (itemIds.length === 0) return [];
    if (itemIds.length > 100) throw new Error('Item detail batches are limited to 100 books');
    const revision = await this.itemObserver?.revision();
    const result = validated(
      'batch library items',
      await batchGetLibraryItems({ client: this.client, body: { libraryItemIds: itemIds } }),
      watchZ.object({
        success: watchZ.literal(true).optional(),
        libraryItems: watchZ.array(libraryItemSchema),
      }),
    );
    const expected = new Set(itemIds);
    const actual = new Set(result.libraryItems.map((item) => item.id));
    if (
      actual.size !== result.libraryItems.length ||
      expected.size !== actual.size ||
      [...actual].some((id) => !expected.has(id))
    )
      throw new AbsRestPayloadError('batch library items', ['incomplete or unexpected item IDs']);
    if (revision !== undefined)
      for (const item of result.libraryItems) await this.itemObserver?.observe(item, revision);
    return result.libraryItems;
  }

  async audioDetails(itemId: string): Promise<AbsAudioDetails | null> {
    const item = await this.libraryItem(itemId);
    if (
      item.mediaType !== 'book' ||
      item.isMissing ||
      item.isInvalid ||
      !item.media.audioFiles?.length
    ) {
      return null;
    }
    const files = item.media.audioFiles;
    const codecs = new Set(files.map((file) => file.codec?.toLowerCase() ?? 'unknown'));
    const bitrates = files
      .map((file) => file.bitRate)
      .filter((value): value is number => typeof value === 'number');
    const channels = files
      .map((file) => file.channels)
      .filter((value): value is number => typeof value === 'number');
    return {
      title: normalizeLibraryItem(item)?.title ?? 'Untitled audiobook',
      libraryId: item.libraryId ?? '',
      source: {
        codec: codecs.size === 1 ? ([...codecs][0] ?? 'unknown') : 'mixed',
        bitrateKbps: bitrates.length === files.length ? Math.max(...bitrates) / 1000 : null,
        channels: channels.length === files.length ? Math.max(...channels) : null,
      },
    };
  }

  async audioSource(itemId: string): Promise<AudioSource | null> {
    return (await this.audioDetails(itemId))?.source ?? null;
  }

  async encodeM4b(itemId: string, options: AbsEncodeOptions): Promise<void> {
    if (
      !Number.isInteger(options.bitrateKbps) ||
      options.bitrateKbps < 8 ||
      options.bitrateKbps > 512
    ) {
      throw new Error('Encoding bitrate must be between 8 and 512 kbps');
    }
    const result = await this.client.post({
      url: '/api/tools/item/{id}/encode-m4b',
      path: { id: itemId },
      query: {
        codec: options.codec,
        bitrate: `${options.bitrateKbps}k`,
        channels: String(options.channels),
      },
      parseAs: 'text',
    });
    if (result.response?.status !== 200) {
      throw new AbsRestError('encode M4B', result.response?.status ?? 0);
    }
  }

  async embedMetadata(itemId: string): Promise<void> {
    const result = await embedAudioFileMetadata({ client: this.client, path: { id: itemId } });
    if (result.response?.status !== 200) {
      throw new AbsRestError('embed metadata', result.response?.status ?? 0);
    }
  }

  async collectionMembers(collectionId: string): Promise<Set<string>> {
    const collection = validated(
      'collection',
      await getCollectionById({ client: this.client, path: { id: collectionId } }),
      collectionSchema,
    );
    if (!collection.books) {
      throw new AbsRestPayloadError('collection', ['books: missing collection members']);
    }
    return new Set(collection.books.map((book) => book.id));
  }

  async createCollection(name: string, libraryId: string, books: string[]): Promise<string> {
    if (books.length === 0) {
      throw new Error('ABS collections require at least one book');
    }
    const collection = validated(
      'create collection',
      await createCollection({ client: this.client, body: { name, libraryId, books } }),
      collectionSchema,
    );
    return collection.id;
  }

  async addCollectionMembers(collectionId: string, books: string[]): Promise<void> {
    if (books.length === 0) {
      return;
    }
    mutationSucceeded(
      'add collection members',
      (
        await addBatchToCollection({
          client: this.client,
          path: { id: collectionId },
          body: { books },
        })
      ).response,
    );
  }

  async removeCollectionMembers(collectionId: string, books: string[]): Promise<void> {
    if (books.length === 0) {
      return;
    }
    mutationSucceeded(
      'remove collection members',
      (
        await removeBatchFromCollection({
          client: this.client,
          path: { id: collectionId },
          body: { books },
        })
      ).response,
    );
  }

  async reorderCollection(collectionId: string, books: string[]): Promise<void> {
    mutationSucceeded(
      'reorder collection',
      (await updateCollection({ client: this.client, path: { id: collectionId }, body: { books } }))
        .response,
    );
  }
}
