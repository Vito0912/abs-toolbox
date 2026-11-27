import type { DomainEventBus, Unsubscribe } from '@abs-toolbox/automation/events';
import type { LibraryStateService } from '../library-state/service.js';
import { readWatchBooks } from './discovery.js';
import { transferWatchUser } from './user-transfer.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { findBookMoves, matchesMovedBook } from '@abs-toolbox/automation/library-watch';
import type { WatchBook } from '@abs-toolbox/automation/library-watch';
import type {
  LibraryWatch,
  LibraryWatchInput,
  LibraryWatchUpdate,
  WatchMove,
  WatchUserState,
} from '@abs-toolbox/contracts/api';
import { DeferJobError } from '@abs-toolbox/automation/jobs';
import type { JobEngine } from '@abs-toolbox/automation/jobs';
import type { SqliteLibraryWatchRepository } from '@abs-toolbox/database';
import type { WatchConnections } from './types.js';

export class LibraryWatchService {
  private unsubscribe: Unsubscribe | undefined;
  private readonly deletingWatchers = new Set<string>();
  private readonly scanningServers = new Set<string>();

  constructor(
    private readonly repository: SqliteLibraryWatchRepository,
    private readonly servers: WatchConnections,
    private readonly jobs: JobEngine,
    private readonly libraryState: LibraryStateService,
    private readonly bus: DomainEventBus,
  ) {}

  start(): void {
    this.jobs.register(
      'library-watch.check-state',
      z.object({ watcherId: z.string(), titleKey: z.string().optional() }),
      async ({ watcherId, titleKey }) => this.scan(watcherId, false, titleKey),
    );
    this.unsubscribe = this.bus.subscribe('toolbox.library-state.changed', async (event) => {
      for (const watcher of await this.repository.list()) {
        if (watcher.serverId !== event.serverId || !watcher.enabled) continue;
        await this.jobs.enqueue(
          'library-watch.check-state',
          { watcherId: watcher.id, titleKey: event.titleKey || undefined },
          { dedupeKey: `watch-state:${watcher.id}:${event.revision}:${event.titleKey}` },
        );
      }
    });
    this.jobs.register(
      'library-watch.scan',
      z.object({ watcherId: z.string() }),
      async ({ watcherId }) => this.scan(watcherId),
    );
  }

  stop(): void {
    this.unsubscribe?.();
  }

  async scanMany(ids: string[]): Promise<void> {
    for (const id of ids) await this.scan(id);
  }

  async enqueue(id: string): Promise<void> {
    const watcher = await this.repository.get(id);
    if (!watcher?.enabled) {
      throw new Error('Enable the library watcher before scanning');
    }
    const result = await this.jobs.enqueue(
      'library-watch.scan',
      { watcherId: id },
      { dedupeKey: `library-watch:${id}` },
    );
    if (result.created && watcher.status !== 'scanning') {
      await this.repository.scanState(id, 'queued');
    }
  }

  private async transferAllowed(watcher: LibraryWatch, userId: string): Promise<boolean> {
    const current = await this.repository.get(watcher.id);
    const capture = await this.servers.userCaptureSettings(watcher.serverId);
    return (
      !!current?.enabled &&
      current.transferUserData &&
      capture.mode !== 'disabled' &&
      capture.selectedUserIds.includes(userId)
    );
  }

  async create(input: LibraryWatchInput): Promise<LibraryWatch> {
    const rest = await this.servers.adminRestClient(input.serverId);
    const library = (await rest.libraries()).libraries.find(
      (entry) => entry.id === input.libraryId,
    );
    if (!library) {
      throw new Error('Choose a library belonging to this server');
    }
    if (
      (await this.repository.list()).some(
        (watcher) => watcher.serverId === input.serverId && watcher.libraryId === input.libraryId,
      )
    ) {
      throw new Error('This library already has a watcher');
    }
    const watcher = await this.repository.create(input, library.name);
    if (watcher.enabled) {
      if (watcher.scanMode !== 'manual') await this.enqueue(watcher.id);
      else await this.jobs.enqueue('library-watch.check-state', { watcherId: watcher.id });
    }
    return (await this.repository.get(watcher.id))!;
  }

  async update(id: string, input: LibraryWatchUpdate) {
    const watcher = await this.repository.update(id, input);
    if (watcher?.enabled) {
      if (watcher.scanMode !== 'manual') await this.enqueue(id);
      else await this.jobs.enqueue('library-watch.check-state', { watcherId: id });
    }
    return watcher;
  }

  async delete(id: string): Promise<boolean> {
    if (this.deletingWatchers.has(id)) throw new Error('This watcher is already being deleted');
    this.deletingWatchers.add(id);
    try {
      const watcher = await this.repository.get(id);
      if (!watcher) return false;
      if (this.scanningServers.has(watcher.serverId))
        throw new Error(
          'Wait for the active scan on this server to finish before deleting this watcher',
        );
      return await this.repository.delete(id);
    } finally {
      this.deletingWatchers.delete(id);
    }
  }

  async scan(id: string, reconcile = true, titleKey?: string): Promise<void> {
    const watcher = await this.repository.get(id);
    if (!watcher?.enabled || this.deletingWatchers.has(id)) {
      return;
    }
    if (this.scanningServers.has(watcher.serverId)) {
      await this.repository.scanState(
        id,
        'queued',
        'Waiting for another library watcher on this server',
      );
      throw new DeferJobError(new Date(Date.now() + 1000));
    }
    this.scanningServers.add(watcher.serverId);
    try {
      await this.scanLibrary(watcher, reconcile, titleKey);
    } finally {
      this.scanningServers.delete(watcher.serverId);
    }
  }

  private async scanLibrary(
    watcher: LibraryWatch,
    reconcile: boolean,
    titleKey?: string,
  ): Promise<void> {
    const id = watcher.id;
    await this.repository.scanState(id, 'scanning');
    try {
      if (reconcile) await this.libraryState.reconcile(watcher.serverId);
      const { books, incompleteCount } = await readWatchBooks(
        this.libraryState,
        watcher.serverId,
        titleKey,
      );
      const libraries = await this.libraryState.libraries(watcher.serverId, [
        watcher.libraryId,
        ...books.map((book) => book.libraryId),
      ]);
      const libraryNames = new Map(libraries.map((library) => [library.id, library.name]));
      if (!libraryNames.has(watcher.libraryId))
        throw new Error('Watched library is unavailable on this server');
      const history = await this.repository.serverHistory(watcher.serverId);
      const activeWatchers = new Set((await this.repository.list()).map((entry) => entry.id));
      const latestMoves = new Map<string, WatchMove>();
      for (const move of history.filter((entry) => entry.status === 'completed')) {
        if (!latestMoves.has(move.sourceId)) latestMoves.set(move.sourceId, move);
        if (!latestMoves.has(move.targetId)) latestMoves.set(move.targetId, move);
      }
      const cached = new Map(
        (await this.libraryState.repository.items(watcher.serverId, titleKey)).map((item) => [
          item.id,
          item,
        ]),
      );
      const consumed = new Set(
        [...latestMoves]
          .filter(([itemId, move]) => {
            const restoredAt = cached.get(itemId)?.restoredAt;
            return move.sourceId === itemId && (!restoredAt || restoredAt <= move.createdAt);
          })
          .map(([itemId]) => itemId),
      );
      const { matches, ambiguousCount } = findBookMoves(
        books.filter(
          (book) => libraryNames.has(book.libraryId) && (!book.isMissing || !consumed.has(book.id)),
        ),
      );
      for (const match of matches) {
        const lastMove = latestMoves.get(match.source.id);
        const previous = lastMove && activeWatchers.has(lastMove.watcherId) ? lastMove : undefined;
        if (
          previous
            ? previous.watcherId !== watcher.id
            : match.source.libraryId !== watcher.libraryId
        ) {
          continue;
        }
        const targetPresenceAt = cached.get(match.target.id)?.restoredAt ?? null;
        const sourcePresenceAt = cached.get(match.source.id)?.restoredAt ?? null;
        const existing = history.find(
          (move) =>
            (move.sourceId === match.source.id || move.targetId === match.target.id) &&
            move.targetPresenceAt === targetPresenceAt &&
            (!sourcePresenceAt || move.createdAt >= sourcePresenceAt),
        );
        if (existing && (existing.watcherId !== watcher.id || existing.status === 'completed')) {
          continue;
        }
        if (
          !existing &&
          (!match.target.addedAt || match.target.addedAt < Date.parse(watcher.createdAt)) &&
          (!targetPresenceAt || targetPresenceAt < watcher.createdAt)
        ) {
          continue;
        }
        if (
          existing &&
          (existing.sourceId !== match.source.id || existing.targetId !== match.target.id)
        ) {
          continue;
        }
        if (!watcher.transferUserData) {
          if (!existing) {
            const now = new Date().toISOString();
            await this.repository.saveMove({
              id: randomUUID(),
              watcherId: watcher.id,
              sourceId: match.source.id,
              targetId: match.target.id,
              targetPresenceAt,
              sourceLibraryId: match.source.libraryId,
              targetLibraryId: match.target.libraryId,
              sourceLibraryName: libraryNames.get(match.source.libraryId)!,
              targetLibraryName: libraryNames.get(match.target.libraryId)!,
              title: match.target.media.metadata.title,
              status: 'detected',
              users: [],
              error: null,
              createdAt: now,
              updatedAt: now,
            });
          }
          continue;
        }
        await this.migrate(watcher, match.source, match.target, libraryNames, existing);
      }
      await this.repository.scanState(
        id,
        'idle',
        incompleteCount
          ? `Incomplete file metadata: ${incompleteCount} possible move groups skipped.`
          : null,
        ambiguousCount,
        reconcile,
      );
    } catch (error) {
      await this.repository.scanState(
        id,
        error instanceof DeferJobError ? 'queued' : 'failed',
        error instanceof DeferJobError
          ? 'Waiting for active playback to finish'
          : error instanceof Error
            ? error.message
            : String(error),
      );
      throw error;
    }
  }

  private async snapshot(
    watcher: LibraryWatch,
    source: WatchBook,
    target: WatchBook,
    libraryNames: ReadonlyMap<string, string>,
    detected?: WatchMove,
  ): Promise<WatchMove> {
    const rest = await this.servers.adminRestClient(watcher.serverId);
    const sessions = (await rest.listeningSessions()).filter(
      (session) => session.libraryItemId === source.id && !session.episodeId,
    );
    const users: WatchUserState[] = [];
    for (const user of await rest.users()) {
      const records = await rest.userProgress(user.id);
      const progress =
        records.find((record) => record.libraryItemId === source.id && !record.episodeId) ?? null;
      const userSessions = sessions.filter((session) => session.userId === user.id);
      if (!progress && !userSessions.length) {
        continue;
      }
      users.push({
        userId: user.id,
        username: user.username ?? user.id,
        progress,
        targetProgress:
          records.find((record) => record.libraryItemId === target.id && !record.episodeId) ?? null,
        sessions: userSessions,
        completedSessionIds: [],
        status: 'pending',
        message: null,
      });
    }
    const now = new Date().toISOString();
    const move: WatchMove = {
      id: detected?.id ?? randomUUID(),
      watcherId: watcher.id,
      sourceId: source.id,
      targetId: target.id,
      targetPresenceAt:
        (await this.libraryState.repository.get(watcher.serverId, target.id))?.restoredAt ?? null,
      sourceLibraryId: source.libraryId,
      targetLibraryId: target.libraryId,
      sourceLibraryName: libraryNames.get(source.libraryId)!,
      targetLibraryName: libraryNames.get(target.libraryId)!,
      title: target.media.metadata.title,
      status: 'pending',
      users,
      error: null,
      createdAt: now,
      updatedAt: now,
    };
    await this.repository.saveMove(move);
    return move;
  }

  private async migrate(
    watcher: LibraryWatch,
    source: WatchBook,
    target: WatchBook,
    libraryNames: ReadonlyMap<string, string>,
    existing?: WatchMove,
  ): Promise<void> {
    const admin = await this.servers.adminRestClient(watcher.serverId);
    const open = await admin.openSessions();
    if (
      open.some(
        (session) =>
          session['libraryItemId'] === source.id || session['libraryItemId'] === target.id,
      )
    ) {
      throw new DeferJobError(new Date(Date.now() + 60_000));
    }
    const move =
      !existing || existing.status === 'detected'
        ? await this.snapshot(watcher, source, target, libraryNames, existing)
        : existing;
    try {
      for (const user of move.users) {
        if (user.status === 'completed') {
          continue;
        }
        const current = await this.repository.get(watcher.id);
        if (!current?.enabled || !current.transferUserData) {
          move.status = 'partial';
          await this.repository.saveMove(move);
          return;
        }
        const capture = await this.servers.userCaptureSettings(watcher.serverId);
        if (capture.mode === 'disabled' || !capture.selectedUserIds.includes(user.userId)) {
          user.status = 'skipped';
          user.message = 'User API key access is disabled or this user is not selected.';
          await this.repository.saveMove(move);
          continue;
        }
        const freshSource = await admin.watchBook(source.id);
        const freshTarget = await admin.watchBook(target.id);
        if (
          !freshSource ||
          !freshTarget ||
          freshSource.libraryId !== source.libraryId ||
          freshTarget.libraryId !== target.libraryId ||
          !libraryNames.has(freshSource.libraryId) ||
          !libraryNames.has(freshTarget.libraryId) ||
          !matchesMovedBook(freshSource, freshTarget)
        ) {
          throw new Error('Book metadata or missing status changed; transfer stopped');
        }
        await transferWatchUser({
          watcher,
          move,
          user,
          target: freshTarget,
          admin,
          rest: await this.servers.userRestClient(watcher.serverId, user.userId),
          repository: this.repository,
          canTransfer: () => this.transferAllowed(watcher, user.userId),
        });
      }
      move.status = move.users.every((user) => user.status === 'completed')
        ? 'completed'
        : 'partial';
      move.error = null;
      await this.repository.saveMove(move);
    } catch (error) {
      move.status = 'failed';
      move.error = error instanceof Error ? error.message : String(error);
      await this.repository.saveMove(move);
      throw error;
    }
  }
}
