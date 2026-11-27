import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  openDatabase,
  EncryptedSecretRepository,
  SqliteServerRepository,
  SqliteLibraryStateRepository,
} from './index.js';
import type { LibraryStateItem } from './library-state-types.js';

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) {
    await close();
  }
});
async function fixture(filename = ':memory:') {
  const database = await openDatabase(filename);
  cleanup.push(() => database.close());
  const secret = await new EncryptedSecretRepository(database.db, Buffer.alloc(32, 1)).save(
    'secret',
  );
  const server = await new SqliteServerRepository(database.db).create({
    name: 'Home',
    url: 'https://abs.test',
    adminSecretId: secret,
    adminAbsUserId: 'admin',
  });
  return { database, server, repository: new SqliteLibraryStateRepository(database.db) };
}
function item(id = 'book'): LibraryStateItem {
  return {
    id,
    libraryId: 'books',
    title: '  DUNE ',
    missing: false,
    removed: false,
    restoredAt: null,
    normalized: null,
    book: null,
  };
}
describe('shared library state', () => {
  it('persists indexed metadata across database restarts without mixing servers', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'toolbox-state-'));
    cleanup.push(() => rm(directory, { recursive: true, force: true }));
    const path = join(directory, 'state.sqlite');
    const context = await fixture(path);
    await context.repository.save(context.server.id, item());
    await context.database.close();
    cleanup.pop();
    const reopened = await openDatabase(path);
    cleanup.push(() => reopened.close());
    const repository = new SqliteLibraryStateRepository(reopened.db);
    expect(await repository.items(context.server.id, 'dune')).toEqual([item()]);
    expect(await repository.items('another-server', 'dune')).toEqual([]);
    expect(await repository.changes()).toHaveLength(1);
  });
  it('keeps newer event data and newly observed books when an older reconciliation commits', async () => {
    const { repository, server } = await fixture();
    await repository.save(server.id, item());
    const started = (await repository.state(server.id)).revision;
    await repository.save(server.id, { ...item(), missing: true });
    await repository.save(server.id, item('new-book'));
    await repository.reconcile(server.id, [item()], [{ id: 'books', name: 'Books' }], started);
    expect((await repository.get(server.id, 'book'))?.missing).toBe(true);
    expect((await repository.get(server.id, 'new-book'))?.removed).toBe(false);
    expect((await repository.state(server.id)).reconciledAt).not.toBeNull();
  });
  it('retains disappeared books as tombstones and does not acknowledge newer pending changes', async () => {
    const { repository, server } = await fixture();
    await repository.save(server.id, item());
    const change = (await repository.changes())[0]!;
    await repository.reconcile(server.id, [], [], (await repository.state(server.id)).revision);
    expect(await repository.get(server.id, 'book')).toMatchObject({
      title: '  DUNE ',
      missing: true,
      removed: true,
    });
    await repository.acknowledge(server.id, 'dune', change.revision);
    expect(await repository.changes()).toHaveLength(1);
    const latest = (await repository.changes())[0]!;
    await repository.acknowledge(server.id, 'dune', latest.revision);
    expect(await repository.changes()).toEqual([]);
  });
  it('rejects stale item refreshes and clears data when the server identity changes', async () => {
    const { repository, server } = await fixture();
    const started = (await repository.state(server.id)).revision;
    await repository.save(server.id, { ...item(), missing: true, removed: true });
    expect(await repository.save(server.id, item(), started)).toBe(false);
    const beforeClear = (await repository.state(server.id)).revision;
    await repository.clear(server.id);
    expect(await repository.save(server.id, item(), beforeClear)).toBe(false);
    expect(await repository.items(server.id)).toEqual([]);
    expect(await repository.changes(server.id)).toEqual([]);
  });
});
