import { InProcessDomainEventBus } from '@abs-toolbox/automation/events';
import { SqliteLibraryStateRepository } from '@abs-toolbox/database';
import { LibraryStateService } from '../library-state/service.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withAbsScanCache } from '@abs-toolbox/abs/rest';
import { AbsRestClient } from '@abs-toolbox/abs/rest';
import { JobEngine } from '@abs-toolbox/automation/jobs';
import {
  EncryptedSecretRepository,
  SqliteServerRepository,
  SqliteJobRepository,
  SqliteLibraryWatchRepository,
  openDatabase,
} from '@abs-toolbox/database';
import type { WatchProgress, WatchSession } from '@abs-toolbox/contracts/api';
import { LibraryWatchService } from './service.js';

const close: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const cleanup of close.splice(0).reverse()) await cleanup();
});

async function fixture() {
  const database = await openDatabase(':memory:');
  close.push(() => database.close());
  const secretId = await new EncryptedSecretRepository(database.db, Buffer.alloc(32, 1)).save(
    'admin-token',
  );
  const server = await new SqliteServerRepository(database.db).create({
    name: 'Server',
    url: 'http://abs.test',
    adminSecretId: secretId,
    adminAbsUserId: 'admin',
  });
  const repository = new SqliteLibraryWatchRepository(database.db);
  const watcher = await repository.create(
    { serverId: server.id, libraryId: 'library', enabled: true, transferUserData: true },
    'Audiobooks',
  );
  const oldBook = {
    id: 'old',
    libraryId: 'library',
    mediaType: 'book',
    isMissing: true,
    addedAt: 1,
    media: {
      id: 'old-media',
      metadata: { title: 'Book', authors: [{ id: 'author', name: 'Author' }] },
      audioFiles: [{ metadata: { filename: 'book.m4b', size: 9999999 }, duration: 1500 }],
    },
  };
  const newBook = {
    ...structuredClone(oldBook),
    id: 'new',
    isMissing: false,
    addedAt: Date.now() + 1000,
    media: { ...structuredClone(oldBook.media), id: 'new-media' },
  };
  const books = new Map([
    ['old', oldBook],
    ['new', newBook],
  ]);
  const original: WatchProgress = {
    libraryItemId: 'old',
    episodeId: null,
    duration: 1500,
    currentTime: 900,
    progress: 0.6,
    isFinished: false,
    startedAt: 1000,
    finishedAt: null,
    lastUpdate: 10000,
  };
  const progress = new Map<string, WatchProgress[]>([
    ['alice', [original]],
    ['bob', [{ ...original }]],
    ['admin', []],
  ]);
  const session: WatchSession = {
    id: 'original-session',
    userId: 'alice',
    libraryItemId: 'old',
    libraryId: 'library',
    bookId: 'old-media',
    episodeId: null,
    duration: 1500,
    currentTime: 600,
    startTime: 0,
    timeListening: 300,
    startedAt: 1000,
    updatedAt: 5000,
  };
  const sessions = new Map([[session.id, session]]);
  const libraries = new Map([
    ['library', 'Audiobooks'],
    ['destination', 'Completed books'],
    ['third', 'Archive'],
  ]);
  const deniedUsers = new Set<string>();
  const requests: string[] = [];
  const state = {
    mode: 'selected' as 'disabled' | 'selected' | 'all',
    selected: ['alice'],
    open: false,
    failDelete: false,
    failImport: false,
    corruptCopy: false,
    corruptLibrary: false,
    updateSourceDuringImport: false,
    loseImportResponse: false,
    disableAfterImport: false,
    corruptProgress: false,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      const path = url.pathname;
      const userId =
        request.headers.get('authorization') === 'Bearer alice-token'
          ? 'alice'
          : request.headers.get('authorization') === 'Bearer bob-token'
            ? 'bob'
            : 'admin';
      requests.push(`${request.method} ${path} ${userId}`);
      if (path === '/api/me')
        return Response.json({ id: userId, type: userId === 'admin' ? 'admin' : 'user' });
      if (path === '/api/libraries')
        return Response.json({ libraries: [...libraries].map(([id, name]) => ({ id, name })) });
      if (path === '/api/users')
        return Response.json({
          users: [...progress.keys()].map((id) => ({ id, username: id, type: 'user' })),
        });
      if (path.startsWith('/api/users/'))
        return Response.json({ mediaProgress: progress.get(path.split('/').at(-1)!) ?? [] });
      if (path.startsWith('/api/libraries/') && path.endsWith('/items')) {
        const libraryBooks = [...books.values()].filter(
          (book) => book.libraryId === path.split('/')[3],
        );
        const page = Number(url.searchParams.get('page') ?? 0);
        return Response.json({
          results: libraryBooks.slice(page * 100, (page + 1) * 100),
          total: libraryBooks.length,
        });
      }
      if (path === '/api/items/batch/get') {
        const body = JSON.parse(await request.text()) as { libraryItemIds: string[] };
        return Response.json({
          libraryItems: body.libraryItemIds.map((id) => books.get(id)),
        });
      }
      if (path.startsWith('/api/items/')) {
        if (userId !== 'admin' && deniedUsers.has(userId)) {
          return new Response('Forbidden', { status: 403 });
        }
        return Response.json(books.get(path.split('/').at(-1)!));
      }
      if (path === '/api/sessions/open')
        return Response.json({
          sessions: state.open ? [{ id: 'open', userId: 'alice', libraryItemId: 'new' }] : [],
        });
      if (path === '/api/sessions') {
        const list = [...sessions.values()];
        const page = Number(url.searchParams.get('page'));
        return Response.json({
          total: list.length,
          sessions: list.slice(page * 100, (page + 1) * 100),
        });
      }
      if (request.method === 'PATCH' && path.startsWith('/api/me/progress/')) {
        const body: unknown = await request.json();
        const parsed = (await import('@abs-toolbox/contracts/api')).watchProgressSchema.parse({
          libraryItemId: path.split('/').at(-1)!,
          ...Object(body),
          ...(state.corruptProgress ? { currentTime: 1 } : {}),
          lastUpdate: Date.now(),
        });
        progress.set(userId, [
          ...(progress.get(userId) ?? []).filter(
            (record) => record.libraryItemId !== parsed.libraryItemId,
          ),
          parsed,
        ]);
        return new Response('OK');
      }
      if (path === '/api/session/local') {
        if (state.failImport) return new Response('failed', { status: 500 });
        const parsed = (await import('@abs-toolbox/contracts/api')).watchSessionSchema.parse(
          await request.json(),
        );
        const imported = {
          ...parsed,
          userId,
          ...(state.corruptCopy ? { timeListening: 1 } : {}),
          ...(state.corruptLibrary ? { libraryId: 'library' } : {}),
        };
        const existing = sessions.get(imported.id);
        sessions.set(
          imported.id,
          existing
            ? { ...existing, currentTime: imported.currentTime, updatedAt: imported.updatedAt }
            : imported,
        );
        const records = progress.get(userId) ?? [];
        const current = records.find((record) => record.libraryItemId === imported.libraryItemId);
        if (!current || (current.lastUpdate ?? 0) <= imported.updatedAt) {
          progress.set(userId, [
            ...records.filter((record) => record.libraryItemId !== imported.libraryItemId),
            {
              ...original,
              libraryItemId: imported.libraryItemId,
              currentTime: imported.currentTime,
              progress: imported.currentTime / imported.duration,
              lastUpdate: Date.now(),
            },
          ]);
        }
        if (state.updateSourceDuringImport) {
          const originalSession = sessions.get('original-session')!;
          originalSession.currentTime += 10;
          originalSession.timeListening = 310;
          originalSession.updatedAt += 100;
        }
        if (state.disableAfterImport) state.mode = 'disabled';
        if (state.loseImportResponse) {
          state.loseImportResponse = false;
          throw new Error('Response lost');
        }
        return new Response('OK');
      }
      if (request.method === 'DELETE' && path.startsWith('/api/sessions/')) {
        if (state.failDelete) {
          state.failDelete = false;
          return new Response('failed', { status: 500 });
        }
        sessions.delete(path.split('/').at(-1)!);
        return new Response('OK');
      }
      throw new Error(`Unexpected request ${request.method} ${path}`);
    }),
  );
  const connections = {
    adminRestClient: async () => new AbsRestClient('http://abs.test', 'admin-token'),
    userRestClient: vi.fn(
      async (_serverId: string, userId: string) =>
        new AbsRestClient('http://abs.test', `${userId}-token`),
    ),
    userCaptureSettings: async () => ({ mode: state.mode, selectedUserIds: state.selected }),
  };
  const jobs = new JobEngine(new SqliteJobRepository(database.db));
  const bus = new InProcessDomainEventBus();
  const libraryState = new LibraryStateService(
    new SqliteLibraryStateRepository(database.db),
    connections,
    jobs,
    bus,
  );
  const service = new LibraryWatchService(repository, connections, jobs, libraryState, bus);
  return {
    service,
    libraryState,
    bus,
    jobs,
    database,
    server,
    secretId,
    libraries,
    deniedUsers,
    repository,
    watcher,
    state,
    sessions,
    progress,
    requests,
    connections,
    books,
    restartService: () => new LibraryWatchService(repository, connections, jobs, libraryState, bus),
  };
}

describe('library watcher with real REST and SQLite boundaries', () => {
  it('copies sessions under their original user, verifies before deleting, and preserves final progress', async () => {
    const context = await fixture();
    await context.service.scan(context.watcher.id);
    const copies = [...context.sessions.values()];
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({
      userId: 'alice',
      libraryItemId: 'new',
      bookId: 'new-media',
      timeListening: 300,
      startedAt: 1000,
      updatedAt: 5000,
    });
    expect(
      context.progress.get('alice')?.find((record) => record.libraryItemId === 'new'),
    ).toMatchObject({ currentTime: 900, progress: 0.6 });
    const history = await context.repository.history(context.watcher.id);
    expect(history[0]).toMatchObject({
      status: 'partial',
      users: [
        { userId: 'alice', status: 'completed', completedSessionIds: ['original-session'] },
        { userId: 'bob', status: 'skipped' },
      ],
    });
    expect(history[0]?.users[0]?.sessions[0]?.id).toBe('original-session');
    await context.service.scan(context.watcher.id);
    expect(context.sessions.size).toBe(1);
    expect(
      context.requests.filter((request) => request.startsWith('POST /api/session/local')),
    ).toHaveLength(1);
  });
  it('does not create or use user keys when capture is disabled, even if a managed key remains stored', async () => {
    const context = await fixture();
    context.state.mode = 'disabled';
    await context.service.scan(context.watcher.id);
    expect(context.connections.userRestClient).not.toHaveBeenCalled();
    expect(context.sessions.has('original-session')).toBe(true);
    expect(
      context.requests.some((request) =>
        /^(PATCH|POST|DELETE) (?!\/api\/items\/batch\/get\b)/.test(request),
      ),
    ).toBe(false);
    expect((await context.repository.history(context.watcher.id))[0]?.status).toBe('partial');
  });
  it('preserves existing zero progress on a target in another library', async () => {
    const context = await fixture();
    context.books.get('new')!.libraryId = 'destination';
    context.progress.get('alice')!.push({
      libraryItemId: 'new',
      episodeId: null,
      duration: 1500,
      currentTime: 0,
      progress: 0,
      isFinished: false,
      lastUpdate: 1,
    });
    await context.service.scan(context.watcher.id);
    expect(
      context.progress.get('alice')?.find((record) => record.libraryItemId === 'new')?.currentTime,
    ).toBe(0);
  });
  it.each(['delete failure', 'lost import response'])(
    'recovers from %s without duplicate sessions',
    async (failure) => {
      const context = await fixture();
      context.state.failDelete = failure === 'delete failure';
      context.state.loseImportResponse = failure === 'lost import response';
      await expect(context.service.scan(context.watcher.id)).rejects.toThrow();
      expect(context.sessions.has('original-session')).toBe(true);
      expect(context.sessions.size).toBe(2);
      await context.service.scan(context.watcher.id);
      expect(context.sessions.size).toBe(1);
      expect(context.sessions.has('original-session')).toBe(false);
      expect(
        context.requests.filter((request) => request.startsWith('POST /api/session/local')),
      ).toHaveLength(1);
    },
  );
  it('retains originals if the copy cannot be verified', async () => {
    const context = await fixture();
    context.state.corruptCopy = true;
    await expect(context.service.scan(context.watcher.id)).rejects.toThrow('could not be verified');
    expect(context.sessions.has('original-session')).toBe(true);
    expect(context.requests.some((request) => request.startsWith('DELETE'))).toBe(false);
  });
  it('waits for active playback and does not mutate user state', async () => {
    const context = await fixture();
    context.state.open = true;
    await expect(context.service.scan(context.watcher.id)).rejects.toThrow('waiting');
    expect(
      context.requests.some((request) =>
        /^(PATCH|POST|DELETE) (?!\/api\/items\/batch\/get\b)/.test(request),
      ),
    ).toBe(false);
  });
  it('does not transfer old duplicates, ambiguous matches, or disabled watchers', async () => {
    const context = await fixture();
    context.books.get('new')!.addedAt = 1;
    await context.service.scan(context.watcher.id);
    expect(await context.repository.history(context.watcher.id)).toEqual([]);
    context.books.get('new')!.addedAt = Date.now() + 1000;
    context.books.set('duplicate', {
      ...structuredClone(context.books.get('new')!),
      id: 'duplicate',
    });
    await context.service.scan(context.watcher.id);
    expect((await context.repository.get(context.watcher.id))?.ambiguousCount).toBe(1);
    expect(await context.repository.history(context.watcher.id)).toEqual([]);
    await context.repository.update(context.watcher.id, { enabled: false, transferUserData: true });
    context.requests.length = 0;
    await context.service.scan(context.watcher.id);
    expect(context.requests).toEqual([]);
  });
  it('validates library scope and uniqueness at the service boundary', async () => {
    const context = await fixture();
    await expect(
      context.service.create({
        serverId: context.watcher.serverId,
        libraryId: 'other',
        enabled: true,
        transferUserData: true,
      }),
    ).rejects.toThrow('belonging');
    await expect(
      context.service.create({
        serverId: context.watcher.serverId,
        libraryId: 'library',
        enabled: true,
        transferUserData: true,
      }),
    ).rejects.toThrow('already');
  });
  it('records detections without changing ABS while transfer is disabled, then processes them when enabled', async () => {
    const context = await fixture();
    await context.repository.update(context.watcher.id, { enabled: true, transferUserData: false });
    await context.service.scan(context.watcher.id);
    expect((await context.repository.history(context.watcher.id))[0]?.status).toBe('detected');
    expect(
      context.requests.some((request) =>
        /^(PATCH|POST|DELETE) (?!\/api\/items\/batch\/get\b)/.test(request),
      ),
    ).toBe(false);
    await context.repository.update(context.watcher.id, { enabled: true, transferUserData: true });
    await context.service.scan(context.watcher.id);
    expect(context.sessions.has('original-session')).toBe(false);
    expect(await context.repository.history(context.watcher.id)).toHaveLength(1);
  });
  it('retains the original if user access is disabled after import and before deletion', async () => {
    const context = await fixture();
    context.state.disableAfterImport = true;
    await context.service.scan(context.watcher.id);
    expect(context.sessions.has('original-session')).toBe(true);
    expect(context.requests.some((request) => request.startsWith('DELETE'))).toBe(false);
    expect((await context.repository.history(context.watcher.id))[0]?.users[0]?.status).toBe(
      'skipped',
    );
  });
  it('verifies progress before importing sessions', async () => {
    const context = await fixture();
    context.state.corruptProgress = true;
    await expect(context.service.scan(context.watcher.id)).rejects.toThrow(
      'Progress could not be verified',
    );
    expect(context.requests.some((request) => /^(POST|DELETE)/.test(request))).toBe(false);
    expect(context.sessions.has('original-session')).toBe(true);
  });
  it('retains session-only history without recreating deliberately removed progress', async () => {
    const context = await fixture();
    context.progress.set('alice', []);
    await context.service.scan(context.watcher.id);
    expect(context.sessions.has('original-session')).toBe(true);
    expect(
      context.requests.some((request) =>
        /^(PATCH|POST|DELETE) (?!\/api\/items\/batch\/get\b)/.test(request),
      ),
    ).toBe(false);
    expect((await context.repository.history(context.watcher.id))[0]?.users[0]?.message).toContain(
      'without progress',
    );
  });
  it('preserves finished dates and final listening position', async () => {
    const context = await fixture();
    Object.assign(context.progress.get('alice')![0]!, {
      isFinished: true,
      finishedAt: 4321,
      progress: 1,
    });
    await context.service.scan(context.watcher.id);
    expect(
      context.progress.get('alice')?.find((record) => record.libraryItemId === 'new'),
    ).toMatchObject({ currentTime: 900, isFinished: true, finishedAt: 4321, startedAt: 1000 });
  });
  it('recognizes a second move after the first without stale missing entries causing ambiguity', async () => {
    const context = await fixture();
    context.progress.set('bob', []);
    await context.service.scan(context.watcher.id);
    expect((await context.repository.history(context.watcher.id))[0]?.status).toBe('completed');
    const current = context.books.get('new')!;
    current.isMissing = true;
    context.books.set('next', {
      ...structuredClone(current),
      id: 'next',
      isMissing: false,
      addedAt: Date.now() + 1000,
      media: { ...structuredClone(current.media), id: 'next-media' },
    });
    await context.service.scan(context.watcher.id);
    expect([...context.sessions.values()]).toHaveLength(1);
    expect([...context.sessions.values()][0]).toMatchObject({
      libraryItemId: 'next',
      bookId: 'next-media',
    });
    expect(await context.repository.history(context.watcher.id)).toHaveLength(2);
  });
  it('excludes an entire title group when an incomplete candidate could conceal ambiguity', async () => {
    const context = await fixture();
    const duplicate = { ...structuredClone(context.books.get('new')!), id: 'incomplete' };
    duplicate.media.audioFiles[0]!.metadata.size = 0;
    context.books.set('incomplete', duplicate);
    await context.service.scan(context.watcher.id);
    expect(await context.repository.history(context.watcher.id)).toEqual([]);
    expect((await context.repository.get(context.watcher.id))?.lastError).toContain(
      'Incomplete file metadata',
    );
    expect(
      context.requests.some((request) =>
        /^(PATCH|POST|DELETE) (?!\/api\/items\/batch\/get\b)/.test(request),
      ),
    ).toBe(false);
  });
  it('accepts ABS null listening totals on zero-time sessions elsewhere in the history', async () => {
    const context = await fixture();
    const original = context.sessions.get('original-session')!;
    context.sessions.set('zero-session', { ...original, id: 'zero-session', timeListening: null });
    await context.service.scan(context.watcher.id);
    expect(context.sessions.size).toBe(2);
    expect([...context.sessions.values()].every((session) => session.libraryItemId === 'new')).toBe(
      true,
    );
    expect(
      [...context.sessions.values()].find((session) => session.timeListening === null),
    ).toBeDefined();
  });
  it('moves progress and rewrites all playback-session references across libraries', async () => {
    const context = await fixture();
    context.books.get('new')!.libraryId = 'destination';
    context.books.get('new')!.media.metadata.authors[0]!.id = 'destination-author-id';
    await context.service.scan(context.watcher.id);

    expect([...context.sessions.values()]).toHaveLength(1);
    expect([...context.sessions.values()][0]).toMatchObject({
      userId: 'alice',
      libraryId: 'destination',
      libraryItemId: 'new',
      bookId: 'new-media',
      timeListening: 300,
      startedAt: 1000,
    });
    expect(
      context.progress.get('alice')?.find((record) => record.libraryItemId === 'new'),
    ).toMatchObject({ currentTime: 900, progress: 0.6, startedAt: 1000 });
    expect((await context.repository.history(context.watcher.id))[0]).toMatchObject({
      sourceLibraryId: 'library',
      targetLibraryId: 'destination',
      sourceLibraryName: 'Audiobooks',
      targetLibraryName: 'Completed books',
    });
  });
  it('continues following a book through other libraries without destination watchers', async () => {
    const context = await fixture();
    context.progress.set('bob', []);
    context.books.get('new')!.libraryId = 'destination';
    await context.service.scan(context.watcher.id);
    const current = context.books.get('new')!;
    current.isMissing = true;
    context.books.set('next', {
      ...structuredClone(current),
      id: 'next',
      libraryId: 'third',
      isMissing: false,
      addedAt: Date.now() + 1000,
      media: { ...structuredClone(current.media), id: 'next-media' },
    });
    await context.restartService().scan(context.watcher.id);

    expect([...context.sessions.values()]).toHaveLength(1);
    expect([...context.sessions.values()][0]).toMatchObject({
      libraryId: 'third',
      libraryItemId: 'next',
      bookId: 'next-media',
    });
    expect(
      context.progress.get('alice')?.find((record) => record.libraryItemId === 'next'),
    ).toMatchObject({ currentTime: 900, progress: 0.6 });
    expect(await context.repository.history(context.watcher.id)).toHaveLength(2);
  });
  it('prevents source and destination watchers from making duplicate copies during concurrent scans', async () => {
    const context = await fixture();
    context.books.get('new')!.libraryId = 'destination';
    const destination = await context.repository.create(
      {
        serverId: context.watcher.serverId,
        libraryId: 'destination',
        enabled: true,
        transferUserData: true,
      },
      'Completed books',
    );
    const results = await Promise.allSettled([
      context.service.scan(context.watcher.id),
      context.service.scan(destination.id),
    ]);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    await context.service.scan(destination.id);
    expect(
      context.requests.filter((request) => request.startsWith('POST /api/session/local')),
    ).toHaveLength(1);
    expect(context.sessions.size).toBe(1);
    expect(await context.repository.history(destination.id)).toEqual([]);
  });
  it('rejects ambiguous destinations or sources across libraries', async () => {
    const context = await fixture();
    context.books.set('duplicate', {
      ...structuredClone(context.books.get('new')!),
      id: 'duplicate',
      libraryId: 'destination',
    });
    await context.service.scan(context.watcher.id);
    expect(await context.repository.history(context.watcher.id)).toEqual([]);
    expect((await context.repository.get(context.watcher.id))?.ambiguousCount).toBe(1);
    context.books.delete('duplicate');
    context.books.set('other-source', {
      ...structuredClone(context.books.get('old')!),
      id: 'other-source',
      libraryId: 'destination',
    });
    await context.service.scan(context.watcher.id);
    expect(await context.repository.history(context.watcher.id)).toEqual([]);
    expect((await context.repository.get(context.watcher.id))?.ambiguousCount).toBe(3);
    expect(
      context.requests.some((request) =>
        /^(PATCH|POST|DELETE) (?!\/api\/items\/batch\/get\b)/.test(request),
      ),
    ).toBe(false);
  });
  it('retains originals for users without destination-library access while transferring other users', async () => {
    const context = await fixture();
    context.state.selected = ['alice', 'bob'];
    context.deniedUsers.add('alice');
    context.books.get('new')!.libraryId = 'destination';
    await context.service.scan(context.watcher.id);
    expect(context.sessions.has('original-session')).toBe(true);
    expect(context.progress.get('alice')?.some((record) => record.libraryItemId === 'new')).toBe(
      false,
    );
    expect(
      context.progress.get('bob')?.find((record) => record.libraryItemId === 'new'),
    ).toMatchObject({ currentTime: 900, progress: 0.6 });
    const history = await context.repository.history(context.watcher.id);
    expect(history[0]?.users[0]).toMatchObject({ userId: 'alice', status: 'skipped' });
    expect(history[0]?.users[0]?.message).toContain('destination library');
    expect(history[0]?.users[1]).toMatchObject({ userId: 'bob', status: 'completed' });
  });
  it('verifies the new libraryId before deleting original sessions', async () => {
    const context = await fixture();
    context.books.get('new')!.libraryId = 'destination';
    context.state.corruptLibrary = true;
    await expect(context.service.scan(context.watcher.id)).rejects.toThrow('could not be verified');
    expect(context.sessions.has('original-session')).toBe(true);
    expect(context.requests.some((request) => request.startsWith('DELETE'))).toBe(false);
  });
  it("does not consume another server's move history or inspect its libraries", async () => {
    const context = await fixture();
    const otherServer = await new SqliteServerRepository(context.database.db).create({
      name: 'Other server',
      url: 'http://other-abs.test',
      adminSecretId: context.secretId,
      adminAbsUserId: 'other-admin',
    });
    const otherWatcher = await context.repository.create(
      { serverId: otherServer.id, libraryId: 'library', enabled: true, transferUserData: true },
      'Unrelated books',
    );
    await context.repository.saveMove({
      id: 'other-move',
      watcherId: otherWatcher.id,
      sourceId: 'old',
      targetId: 'foreign-target',
      targetPresenceAt: null,
      sourceLibraryId: 'library',
      targetLibraryId: 'foreign',
      sourceLibraryName: 'Unrelated books',
      targetLibraryName: 'Foreign books',
      title: 'Book',
      status: 'completed',
      users: [],
      error: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    context.books.set('foreign-target', {
      ...structuredClone(context.books.get('new')!),
      id: 'foreign-target',
      libraryId: 'foreign',
    });
    await context.service.scan(context.watcher.id);
    expect(context.sessions.has('original-session')).toBe(false);
    expect(await context.repository.serverHistory(context.watcher.serverId)).toHaveLength(1);
    expect(context.requests.some((request) => request.includes('/libraries/foreign/'))).toBe(false);
  });
  it('retains an original session updated by an offline client during a library move', async () => {
    const context = await fixture();
    context.books.get('new')!.libraryId = 'destination';
    context.state.updateSourceDuringImport = true;
    await expect(context.service.scan(context.watcher.id)).rejects.toThrow(
      'Original session changed',
    );
    expect(context.sessions.has('original-session')).toBe(true);
    expect(context.sessions.get('original-session')?.timeListening).toBe(310);
    expect(context.requests.some((request) => request.startsWith('DELETE'))).toBe(false);
  });
});

describe('watcher lifecycle and periodic scheduling', () => {
  it('deletes a watcher without losing recovery history or changing ABS playback data', async () => {
    const context = await fixture();
    await context.service.scan(context.watcher.id);
    const history = await context.repository.history(context.watcher.id);
    const sessions = [...context.sessions.values()];
    const progress = context.progress.get('alice');
    expect(await context.service.delete(context.watcher.id)).toBe(true);
    expect(await context.repository.list()).toEqual([]);
    expect(await context.repository.get(context.watcher.id)).toBeNull();
    expect(await context.repository.history(context.watcher.id)).toEqual(history);
    expect(await context.repository.serverHistory(context.server.id)).toEqual(history);
    const requests = context.requests.length;
    await context.service.scan(context.watcher.id);
    expect(context.requests).toHaveLength(requests);
    expect([...context.sessions.values()]).toEqual(sessions);
    expect(context.progress.get('alice')).toEqual(progress);
    const recreated = await context.service.create({
      serverId: context.server.id,
      libraryId: 'library',
      enabled: false,
      transferUserData: true,
    });
    expect(recreated.id).toBe(context.watcher.id);
    expect(await context.repository.history(recreated.id)).toEqual(history);
  });

  it('refuses deletion while a scan is active', async () => {
    const context = await fixture();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = context.connections.adminRestClient;
    vi.spyOn(context.connections, 'adminRestClient').mockImplementationOnce(async () => {
      await gate;
      return original();
    });
    const scan = context.service.scan(context.watcher.id);
    try {
      await vi.waitFor(async () =>
        expect((await context.repository.get(context.watcher.id))?.status).toBe('scanning'),
      );
      await expect(context.service.delete(context.watcher.id)).rejects.toThrow('active scan');
      expect(await context.repository.get(context.watcher.id)).not.toBeNull();
    } finally {
      release();
      await scan;
    }
  });
});

describe('watching from shared library state', () => {
  it('detects and transfers a move from WebSocket events without listing inventory', async () => {
    const context = await fixture();
    context.service.start();
    context.libraryState.start();
    context.jobs.start();
    close.push(async () => {
      await context.libraryState.stop();
      context.service.stop();
      await context.jobs.stop();
    });
    for (const id of ['old', 'new']) {
      await context.bus.publish({
        type: 'abs.socket.event',
        serverId: context.server.id,
        eventName: id === 'old' ? 'item_updated' : 'item_added',
        connectionKind: 'admin',
        socketUserId: 'admin',
        payload: context.books.get(id),
        validation: 'valid',
        occurredAt: new Date().toISOString(),
      });
    }
    await vi.waitFor(async () =>
      expect((await context.repository.history(context.watcher.id))[0]?.users[0]?.status).toBe(
        'completed',
      ),
    );
    expect(context.requests.some((request) => /\/libraries\/[^/]+\/items/.test(request))).toBe(
      false,
    );
    expect((await context.repository.get(context.watcher.id))?.lastScanAt).toBeNull();
    expect(
      (await context.libraryState.repository.state(context.server.id)).reconciledAt,
    ).toBeNull();
  });
  it('retains a removed item signature and can detect a replacement after restarting the service', async () => {
    const context = await fixture();
    await context.repository.update(context.watcher.id, { enabled: true, transferUserData: false });
    const source = { ...context.books.get('old')!, isMissing: false };
    const replacement = context.books.get('new')!;
    context.books.set('old', source);
    context.books.delete('new');
    const originalFetch = globalThis.fetch;
    const minifiedFetch: typeof fetch = async (input, init) => {
      const response = await originalFetch(input, init);
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname === '/api/libraries/library/items') {
        return Response.json({
          results: [{ ...source, media: { ...source.media, audioFiles: undefined } }],
          total: 1,
        });
      }
      return response;
    };
    vi.stubGlobal('fetch', minifiedFetch);
    await context.libraryState.reconcile(context.server.id);
    expect(
      (await context.libraryState.repository.get(context.server.id, 'old'))?.book?.media
        .audioFiles[0]?.metadata.filename,
    ).toBe('book.m4b');
    expect(
      context.requests.filter((request) => request.startsWith('POST /api/items/batch/get')),
    ).toHaveLength(1);
    vi.stubGlobal('fetch', originalFetch);
    context.books.delete('old');
    context.books.set('new', replacement);
    context.requests.length = 0;
    const restartedState = new LibraryStateService(
      new SqliteLibraryStateRepository(context.database.db),
      context.connections,
      context.jobs,
      context.bus,
    );
    const restartedWatch = new LibraryWatchService(
      context.repository,
      context.connections,
      context.jobs,
      restartedState,
      context.bus,
    );
    restartedWatch.start();
    restartedState.start();
    context.jobs.start();
    close.push(async () => {
      await restartedState.stop();
      restartedWatch.stop();
      await context.jobs.stop();
    });
    await context.bus.publish({
      type: 'abs.socket.event',
      serverId: context.server.id,
      eventName: 'item_removed',
      connectionKind: 'admin',
      socketUserId: 'admin',
      payload: { id: 'old', libraryId: 'library' },
      validation: 'valid',
      occurredAt: new Date().toISOString(),
    });
    await context.bus.publish({
      type: 'abs.socket.event',
      serverId: context.server.id,
      eventName: 'item_added',
      connectionKind: 'admin',
      socketUserId: 'admin',
      payload: context.books.get('new'),
      validation: 'valid',
      occurredAt: new Date().toISOString(),
    });
    await vi.waitFor(async () =>
      expect((await context.repository.history(context.watcher.id))[0]?.status).toBe('detected'),
    );
    expect((await restartedState.repository.get(context.server.id, 'old'))?.removed).toBe(true);
    expect(context.requests.some((request) => /\/libraries\/[^/]+\/items/.test(request))).toBe(
      false,
    );
    expect(
      context.requests.some((request) =>
        /^(PATCH|POST|DELETE) (?!\/api\/items\/batch\/get\b)/.test(request),
      ),
    ).toBe(false);
  });
  it('blocks transfers while an unknown event could conceal ambiguity, then rechecks local state', async () => {
    const context = await fixture();
    await context.repository.update(context.watcher.id, { enabled: true, transferUserData: false });
    context.service.start();
    context.libraryState.start();
    close.push(async () => {
      await context.libraryState.stop();
      context.service.stop();
      await context.jobs.stop();
    });
    await context.libraryState.repository.markUnresolved(context.server.id, 'unknown');
    await context.libraryState.observe(context.server.id, context.books.get('old'));
    await context.libraryState.observe(context.server.id, context.books.get('new'));
    await context.service.scan(context.watcher.id, false);
    expect(await context.repository.history(context.watcher.id)).toEqual([]);
    await context.libraryState.repository.clearUnresolved(context.server.id, 'unknown');
    await context.libraryState.publishChanges();
    context.jobs.start();
    await vi.waitFor(async () =>
      expect((await context.repository.history(context.watcher.id))[0]?.status).toBe('detected'),
    );
    expect(context.requests.some((request) => /\/libraries\/[^/]+\/items/.test(request))).toBe(
      false,
    );
  });

  it('does not let podcast events block book watching or persist arbitrary credential fields', async () => {
    const context = await fixture();
    context.libraryState.start();
    close.push(async () => context.libraryState.stop());
    await context.bus.publish({
      type: 'abs.socket.event',
      serverId: context.server.id,
      eventName: 'item_added',
      connectionKind: 'admin',
      socketUserId: 'admin',
      payload: { id: 'podcast', mediaType: 'podcast' },
      validation: 'valid',
      occurredAt: new Date().toISOString(),
    });
    expect(await context.libraryState.repository.unresolved(context.server.id)).toEqual([]);
    expect(context.requests).toEqual([]);
    const raw = {
      ...context.books.get('old')!,
      token: 'private-token',
      media: { ...context.books.get('old')!.media, secret: 'private-token' },
    };
    await context.libraryState.observe(context.server.id, raw);
    const stored = await context.libraryState.repository.get(context.server.id, 'old');
    expect(stored?.book?.media.audioFiles[0]?.metadata.filename).toBe('book.m4b');
    expect(JSON.stringify(stored)).not.toContain('private-token');
  });

  it('uses a fresh recovery inventory rather than replaying another tool’s stale batch cache', async () => {
    const context = await fixture();
    context.books.get('old')!.isMissing = false;
    await withAbsScanCache(async () => {
      const rest = await context.connections.adminRestClient();
      for await (const _item of rest.libraryItems('library')) {
        void _item;
      }
      context.books.get('old')!.isMissing = true;
      await context.libraryState.reconcile(context.server.id);
    });
    expect((await context.libraryState.repository.get(context.server.id, 'old'))?.missing).toBe(
      true,
    );
  });

  it('keeps changes durable when item refreshes finish during shutdown', async () => {
    const context = await fixture();
    context.libraryState.start();
    await context.libraryState.stop();
    await context.libraryState.observe(context.server.id, context.books.get('old'));
    await context.libraryState.publishChanges();
    expect(await context.libraryState.repository.changes(context.server.id)).toHaveLength(1);
  });

  it('transfers repeated return moves when ABS restores old item IDs without replacing archives', async () => {
    const context = await fixture();
    context.progress.set('bob', []);
    await context.service.scan(context.watcher.id);
    for (const targetId of ['old', 'new', 'old']) {
      const sourceId = targetId === 'old' ? 'new' : 'old';
      context.books.get(sourceId)!.isMissing = true;
      context.books.get(targetId)!.isMissing = false;
      await context.libraryState.observe(context.server.id, context.books.get(sourceId));
      await context.libraryState.observe(context.server.id, context.books.get(targetId));
      await context.service.scan(context.watcher.id, false);
      expect([...context.sessions.values()]).toHaveLength(1);
      expect([...context.sessions.values()][0]?.libraryItemId).toBe(targetId);
    }
    const moves = await context.repository.history(context.watcher.id);
    expect(moves).toHaveLength(4);
    expect(moves.every((move) => move.status === 'completed')).toBe(true);
    expect(new Set(moves.map((move) => move.id)).size).toBe(4);
    await context.service.scan(context.watcher.id, false);
    expect(await context.repository.history(context.watcher.id)).toHaveLength(4);
  });

  it('hydrates incomplete item events individually and ignores private-user copies', async () => {
    const context = await fixture();
    context.libraryState.start();
    close.push(async () => context.libraryState.stop());
    await context.bus.publish({
      type: 'abs.socket.event',
      serverId: context.server.id,
      eventName: 'item_added',
      connectionKind: 'user',
      socketUserId: 'reader',
      payload: context.books.get('new'),
      validation: 'valid',
      occurredAt: new Date().toISOString(),
    });
    expect(await context.libraryState.repository.items(context.server.id)).toEqual([]);
    await context.bus.publish({
      type: 'abs.socket.event',
      serverId: context.server.id,
      eventName: 'item_added',
      connectionKind: 'admin',
      socketUserId: 'admin',
      payload: { id: 'new' },
      validation: 'valid',
      occurredAt: new Date().toISOString(),
    });
    expect((await context.libraryState.repository.get(context.server.id, 'new'))?.book?.id).toBe(
      'new',
    );
    expect(context.requests.some((request) => request.includes('/api/items/new'))).toBe(true);
    expect(context.requests.some((request) => /\/libraries\/[^/]+\/items/.test(request))).toBe(
      false,
    );
  });
});
