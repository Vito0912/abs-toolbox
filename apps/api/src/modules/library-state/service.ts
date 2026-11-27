import { z } from 'zod';
import type { AbsItemReadObserver } from '@abs-toolbox/abs/rest';
import { AbsRestError, memoizeAbsScanRead, withoutAbsScanCache } from '@abs-toolbox/abs/rest';
import type { LibraryStateItem, SqliteLibraryStateRepository } from '@abs-toolbox/database';
import type { JobEngine } from '@abs-toolbox/automation/jobs';
import type { DomainEventBus, Unsubscribe } from '@abs-toolbox/automation/events';
import type { LibraryStateConnections } from './types.js';
import { stateItem } from './item.js';

const identitySchema = z.object({ id: z.string().min(1) });
export class LibraryStateService {
  private stopped = false;
  private unsubscribe: Unsubscribe | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private publishing: Promise<void> | undefined;
  constructor(
    readonly repository: SqliteLibraryStateRepository,
    private readonly connections: LibraryStateConnections,
    private readonly jobs: JobEngine,
    private readonly bus: DomainEventBus,
  ) {}

  observer(serverId: string): AbsItemReadObserver {
    return {
      revision: async () => (await this.repository.state(serverId)).revision,
      observe: async (raw, revision) => {
        await this.observe(serverId, raw, revision);
      },
    };
  }
  start() {
    this.stopped = false;
    this.jobs.register(
      'library-state.refresh-item',
      z.object({ serverId: z.string(), itemId: z.string() }),
      async ({ serverId, itemId }) => {
        await this.refreshItem(serverId, itemId);
        await this.publishChanges();
      },
    );
    this.unsubscribe = this.bus.subscribe('abs.socket.event', async (event) => {
      if (event.connectionKind !== 'admin') {
        return;
      }
      if (['library_added', 'library_updated', 'library_removed'].includes(event.eventName)) {
        const identity = identitySchema.safeParse(event.payload);
        if (!identity.success) {
          return;
        }
        const state = await this.repository.state(event.serverId);
        const remaining = state.libraries.filter((library) => library.id !== identity.data.id);
        if (event.eventName === 'library_removed') {
          for (const item of await this.repository.items(event.serverId)) {
            if (item.libraryId === identity.data.id) {
              await this.remove(event.serverId, item.id);
            }
          }
          await this.repository.setLibraries(event.serverId, remaining);
        } else {
          const library = z.object({ id: z.string(), name: z.string() }).safeParse(event.payload);
          if (library.success) {
            await this.repository.setLibraries(event.serverId, [...remaining, library.data]);
          }
        }
        await this.publishChanges();
        return;
      }

      if (
        ![
          'item_added',
          'item_updated',
          'item_removed',
          'items_added',
          'items_updated',
          'items_removed',
        ].includes(event.eventName)
      ) {
        return;
      }
      for (const raw of Array.isArray(event.payload) ? event.payload : [event.payload]) {
        const identity = identitySchema.safeParse(raw);
        if (!identity.success) {
          continue;
        }
        const id = identity.data.id;
        if (event.eventName.endsWith('removed')) {
          await this.remove(event.serverId, id);
          continue;
        }
        if (z.object({ mediaType: z.literal('podcast') }).safeParse(raw).success) {
          continue;
        }
        const item = await this.observe(event.serverId, raw);
        if (!item?.book) {
          try {
            await this.refreshItem(event.serverId, id);
          } catch {
            await this.jobs.enqueue(
              'library-state.refresh-item',
              { serverId: event.serverId, itemId: id },
              { dedupeKey: `library-state:${event.serverId}:${id}:${event.occurredAt}` },
            );
          }
        }
      }
      await this.publishChanges();
    });
    this.timer = setInterval(() => {
      void this.publishChanges().catch(() => undefined);
    }, 1000);
    this.timer.unref();
  }
  async stop() {
    this.stopped = true;
    this.unsubscribe?.();
    clearInterval(this.timer);
    await this.publishing;
  }

  async observe(serverId: string, raw: unknown, expectedRevision?: number) {
    const identity = identitySchema.safeParse(raw);
    if (!identity.success) {
      return null;
    }
    const old = await this.repository.get(serverId, identity.data.id);
    if (z.object({ mediaType: z.literal('podcast') }).safeParse(raw).success) {
      if (old) {
        await this.repository.save(
          serverId,
          { ...old, removed: true, missing: null, book: null, normalized: null },
          expectedRevision,
        );
      }
      await this.repository.clearUnresolved(serverId, identity.data.id, expectedRevision);
      return null;
    }
    const item = stateItem(raw, old);
    if (item) {
      await this.repository.save(serverId, item, expectedRevision);
    } else {
      if (old) {
        await this.repository.save(
          serverId,
          { ...old, book: null, normalized: null },
          expectedRevision,
        );
      }
      if (expectedRevision === undefined) {
        await this.repository.markUnresolved(serverId, identity.data.id);
      }
    }
    return item;
  }
  private async remove(serverId: string, itemId: string, expectedRevision?: number) {
    const old = await this.repository.get(serverId, itemId);
    if (old) {
      await this.repository.save(
        serverId,
        {
          ...old,
          missing: true,
          removed: true,
          book: old.book ? { ...old.book, isMissing: true } : null,
        },
        expectedRevision,
      );
    }
    await this.repository.clearUnresolved(serverId, itemId, expectedRevision);
  }
  async refreshItem(serverId: string, itemId: string) {
    const revision = (await this.repository.state(serverId)).revision;
    try {
      const raw = await (await this.connections.adminRestClient(serverId)).libraryItem(itemId);
      const item = await this.observe(serverId, raw, revision);
      if (!item && !z.object({ mediaType: z.literal('podcast') }).safeParse(raw).success) {
        throw new Error('Incomplete ABS book metadata; local state needs recovery');
      }
    } catch (error) {
      if (!(error instanceof AbsRestError) || error.status !== 404) {
        throw error;
      }
      await this.remove(serverId, itemId, revision);
    }
  }
  async libraries(serverId: string, requiredIds: string[]) {
    const cached = (await this.repository.state(serverId)).libraries;
    if (cached.length && requiredIds.every((id) => cached.some((library) => library.id === id))) {
      return cached;
    }
    const rest = await this.connections.adminRestClient(serverId);
    const libraries = (await rest.libraries()).libraries
      .filter((library) => library['mediaType'] !== 'podcast')
      .map(({ id, name }) => ({ id, name }));
    await this.repository.setLibraries(serverId, libraries);
    return libraries;
  }
  async reconcile(serverId: string) {
    return memoizeAbsScanRead(`library-state:${serverId}`, () =>
      withoutAbsScanCache(async () => {
        const started = await this.repository.state(serverId);
        const rest = await this.connections.adminRestClient(serverId);
        const libraries = (await rest.libraries()).libraries.filter(
          (library) => library['mediaType'] !== 'podcast',
        );
        const items = [];
        for (const library of libraries) {
          for await (const raw of rest.libraryItems(library.id)) {
            if (raw['mediaType'] === 'podcast') {
              continue;
            }
            const parsed = stateItem(raw, await this.repository.get(serverId, raw.id));
            if (!parsed || parsed.libraryId !== library.id) {
              throw new Error('Incomplete ABS inventory; shared library state was not replaced');
            }
            items.push(parsed);
          }
        }
        const incomplete = items.filter((item) => !item.book);
        const summaries = new Map(incomplete.map((item) => [item.id, item]));
        const details = new Map<string, LibraryStateItem>();
        for (let offset = 0; offset < incomplete.length; offset += 100) {
          const batch = incomplete.slice(offset, offset + 100);
          for (const detail of await rest.batchLibraryItems(batch.map((item) => item.id))) {
            const summary = summaries.get(detail.id);
            const parsed = stateItem(detail, summary);
            if (!parsed || parsed.libraryId !== summary?.libraryId) {
              throw new Error('Book changed library during reconciliation; retry recovery');
            }
            details.set(detail.id, parsed);
          }
        }
        const complete = items.map((item) => details.get(item.id) ?? item);
        await this.repository.reconcile(
          serverId,
          complete,
          libraries.map(({ id, name }) => ({ id, name })),
          started.revision,
        );
      }),
    );
  }
  publishChanges(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (!this.publishing) {
      this.publishing = this.publishPendingChanges().finally(() => {
        this.publishing = undefined;
      });
    }
    return this.publishing;
  }
  private async publishPendingChanges() {
    const changes = await this.repository.changes();
    const serverIds = new Set(changes.map((change) => change.server_id));
    for (const serverId of serverIds) {
      const group = changes.filter((change) => change.server_id === serverId);
      const notifications =
        group.length > 50
          ? [
              {
                server_id: serverId,
                title_key: '',
                revision: group.reduce((latest, change) => Math.max(latest, change.revision), 0),
              },
            ]
          : group;
      for (const change of notifications) {
        await this.bus.publish({
          type: 'toolbox.library-state.changed',
          serverId,
          titleKey: change.title_key,
          revision: change.revision,
          occurredAt: new Date().toISOString(),
        });
      }
      for (const change of group) {
        await this.repository.acknowledge(serverId, change.title_key, change.revision);
      }
    }
  }
}
