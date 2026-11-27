import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  openDatabase,
  SqliteServerRepository,
  EncryptedSecretRepository,
  SqliteConversionRepository,
  SqliteLibraryWatchRepository,
  SqliteSmartListRepository,
  SqliteToolScanRepository,
  SqliteJobRepository,
} from '@abs-toolbox/database';
import { InProcessDomainEventBus } from '@abs-toolbox/automation/events';
import { JobEngine } from '@abs-toolbox/automation/jobs';
import { scanFetch } from '@abs-toolbox/abs/rest';
import { ToolScanService, scanReasons } from './scan-service.js';

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function fixture() {
  const database = await openDatabase(':memory:');
  cleanup.push(() => database.close());
  const secret = await new EncryptedSecretRepository(database.db, Buffer.alloc(32, 1)).save(
    'token',
  );
  const server = await new SqliteServerRepository(database.db).create({
    name: 'Home',
    url: 'https://abs.test',
    adminSecretId: secret,
    adminAbsUserId: 'admin',
  });
  const policies = new SqliteConversionRepository(database.db);
  const watchers = new SqliteLibraryWatchRepository(database.db);
  const lists = new SqliteSmartListRepository(database.db);
  const repository = new SqliteToolScanRepository(database.db);
  const jobsRepository = new SqliteJobRepository(database.db);
  const jobs = new JobEngine(jobsRepository);
  const bus = new InProcessDomainEventBus();
  const services = {
    isConnected: () => true,
    conversions: vi.fn(async () => {}),
    smartLists: vi.fn(async () => {}),
    libraryWatch: vi.fn(async () => {}),
  };
  const scheduler = new ToolScanService(repository, services, jobs, bus);
  scheduler.start();
  cleanup.push(async () => scheduler.stop());
  async function policy() {
    return policies.savePolicy({
      name: 'Policy',
      serverId: server.id,
      libraryId: 'library',
      enabled: true,
      maxParallel: 1,
      startDelaySeconds: 0,
      dryRun: true,
    });
  }
  async function connection(connected: boolean) {
    await bus.publish({
      type: 'toolbox.abs.connection.changed',
      serverId: server.id,
      connectionKind: 'admin',
      userId: 'admin',
      connected,
      occurredAt: new Date().toISOString(),
    });
  }
  return {
    database,
    bus,
    server,
    policies,
    watchers,
    lists,
    repository,
    services,
    scheduler,
    jobsRepository,
    policy,
    connection,
  };
}

describe('shared tool scan coordinator', () => {
  it('defaults to no recovery scans on startup, intervals or reconnect', async () => {
    const context = await fixture();
    await context.policy();
    await context.watchers.create(
      { serverId: context.server.id, libraryId: 'library', enabled: true, scanMode: 'manual' },
      'Books',
    );
    await context.lists.create({
      serverId: context.server.id,
      name: 'Collection',
      target: { kind: 'collection', libraryId: 'library' },
      rule: { type: 'predicate', predicate: { field: 'author', operator: 'is', value: 'Author' } },
      order: { field: 'title', direction: 'asc' },
      enabled: true,
    });
    await context.connection(true);
    await context.scheduler.run(context.server.id);
    expect(context.services.conversions).not.toHaveBeenCalled();
    expect(context.services.smartLists).not.toHaveBeenCalled();
    expect(context.services.libraryWatch).not.toHaveBeenCalled();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 3 * 60 * 60_000);
    await context.scheduler.tick();
    expect(await context.repository.pending()).toEqual([]);
    await context.connection(false);
    await context.connection(true);
    await context.scheduler.run(context.server.id);
    expect(context.services.conversions).not.toHaveBeenCalled();
    expect(context.services.smartLists).not.toHaveBeenCalled();
    expect(context.services.libraryWatch).not.toHaveBeenCalled();
  });

  it('does not turn WebSocket item events into recovery inventory scans', async () => {
    const context = await fixture();
    await context.watchers.create(
      { serverId: context.server.id, libraryId: 'library', enabled: true, scanMode: 'manual' },
      'Books',
    );
    await context.watchers.create(
      {
        serverId: context.server.id,
        libraryId: 'disabled',
        enabled: false,
        scanMode: 'on-reconnect',
      },
      'Disabled',
    );
    await context.bus.publish({
      type: 'abs.library.item.removed',
      serverId: context.server.id,
      libraryId: 'library',
      itemId: 'old-book',
      occurredAt: new Date().toISOString(),
    });
    expect(await context.repository.pending()).toEqual([]);
    await context.scheduler.run(context.server.id);
    expect(context.services.libraryWatch).not.toHaveBeenCalled();
    expect(context.services.conversions).not.toHaveBeenCalled();
    expect(context.services.smartLists).not.toHaveBeenCalled();
  });

  it('rescans only opted-in targets after reconnect, including repeated reconnects', async () => {
    const context = await fixture();
    await context.policy();
    await context.policies.saveScanSettings({ scanMode: 'on-reconnect', scanIntervalMinutes: 60 });
    await context.watchers.create(
      { serverId: context.server.id, libraryId: 'library', enabled: true, scanMode: 'on-boot' },
      'Books',
    );
    await context.connection(true);
    await context.scheduler.run(context.server.id);
    for (let count = 0; count < 2; count++) {
      await context.connection(false);
      await context.connection(true);
      await context.scheduler.run(context.server.id);
    }
    expect(context.services.conversions).toHaveBeenCalledTimes(3);
    expect(context.services.libraryWatch).toHaveBeenCalledTimes(1);
  });

  it('aligns 5, 10 and 60 minute schedules and shares inventory across due tools', async () => {
    const context = await fixture();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-01T12:00:00Z'));
    await context.policy();
    await context.policies.saveScanSettings({ scanMode: 'interval', scanIntervalMinutes: 5 });
    const ten = await context.watchers.create(
      {
        serverId: context.server.id,
        libraryId: 'ten',
        enabled: true,
        scanMode: 'interval',
        scanIntervalMinutes: 10,
      },
      'Ten minute library',
    );
    const watcher = await context.watchers.create(
      {
        serverId: context.server.id,
        libraryId: 'library',
        enabled: true,
        scanMode: 'interval',
        scanIntervalMinutes: 60,
      },
      'Books',
    );
    const fetch = vi.fn(async () => Response.json({}));
    vi.stubGlobal('fetch', fetch);
    const read = async () => {
      await scanFetch(new Request('https://abs.test/api/libraries/library/items'));
    };
    context.services.conversions.mockImplementation(read);
    context.services.libraryWatch.mockImplementation(read);
    await context.connection(true);
    await context.scheduler.run(context.server.id);
    expect(fetch).toHaveBeenCalledTimes(1);
    context.services.conversions.mockClear();
    context.services.libraryWatch.mockClear();
    fetch.mockClear();
    vi.setSystemTime(new Date('2026-11-01T12:05:00Z'));
    await context.scheduler.tick();
    await context.scheduler.run(context.server.id);
    expect(context.services.conversions).toHaveBeenLastCalledWith(context.server.id, ['all']);
    expect(context.services.libraryWatch).not.toHaveBeenCalled();
    vi.setSystemTime(new Date('2026-11-01T12:10:00Z'));
    await context.scheduler.tick();
    await context.scheduler.run(context.server.id);
    expect(context.services.conversions).toHaveBeenLastCalledWith(context.server.id, ['all']);
    vi.setSystemTime(new Date('2026-11-01T13:00:00Z'));
    fetch.mockClear();
    await context.scheduler.tick();
    await context.scheduler.run(context.server.id);
    expect(context.services.libraryWatch).toHaveBeenLastCalledWith(
      expect.arrayContaining([ten.id, watcher.id]),
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(
      (await context.jobsRepository.listRecent()).filter((job) => job.kind === 'tools.scan-server'),
    ).toHaveLength(1);
  });

  it('retains durable requests on failure and retries only unfinished work', async () => {
    const context = await fixture();
    await context.policy();
    await context.watchers.create(
      { serverId: context.server.id, libraryId: 'library', enabled: true, scanMode: 'on-boot' },
      'Books',
    );
    await context.policies.saveScanSettings({ scanMode: 'on-boot', scanIntervalMinutes: 60 });
    context.services.libraryWatch.mockRejectedValueOnce(new Error('ABS unavailable'));
    await context.connection(true);
    await expect(context.scheduler.run(context.server.id)).rejects.toThrow('Tool scan failed');
    expect(await context.repository.pending()).toHaveLength(1);
    await context.scheduler.run(context.server.id);
    expect(context.services.conversions).toHaveBeenCalledTimes(1);
    expect(context.services.libraryWatch).toHaveBeenCalledTimes(2);
    expect(await context.repository.pending()).toEqual([]);
  });

  it('keeps a request arriving during a scan instead of acknowledging it away', async () => {
    const context = await fixture();
    await context.policy();
    await context.policies.saveScanSettings({ scanMode: 'on-reconnect', scanIntervalMinutes: 60 });
    context.services.conversions.mockImplementationOnce(async () => {
      await context.repository.request(context.server.id, scanReasons.reconnect);
    });
    await context.connection(true);
    await context.scheduler.run(context.server.id);
    expect(context.services.conversions).toHaveBeenCalledTimes(2);
    expect(await context.repository.pending()).toEqual([]);
  });
});

it('does not repeat startup conversion scans when an item event arrives during the batch', async () => {
  const context = await fixture();
  await context.policy();
  await context.watchers.create(
    { serverId: context.server.id, libraryId: 'library', enabled: true, scanMode: 'on-boot' },
    'Books',
  );
  await context.policies.saveScanSettings({ scanMode: 'on-boot', scanIntervalMinutes: 60 });
  context.services.libraryWatch.mockImplementationOnce(async () => {
    await context.bus.publish({
      type: 'abs.library.item.removed',
      serverId: context.server.id,
      libraryId: 'library',
      itemId: 'book',
      occurredAt: new Date().toISOString(),
    });
  });
  await context.connection(true);
  await context.scheduler.run(context.server.id);
  expect(context.services.conversions).toHaveBeenCalledTimes(1);
  expect(context.services.libraryWatch).toHaveBeenCalledTimes(1);
  expect(await context.repository.pending()).toEqual([]);
});
