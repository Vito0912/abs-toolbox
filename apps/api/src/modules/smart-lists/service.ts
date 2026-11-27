import { z } from 'zod';
import { normalizeLibraryItem } from '@abs-toolbox/abs/normalization';
import type { NormalizedLibraryItem } from '@abs-toolbox/contracts/domain';
import type { DomainEventBus, Unsubscribe } from '@abs-toolbox/automation/events';
import { JobEngine } from '@abs-toolbox/automation/jobs';
import {
  compilePlan,
  evaluatePlan,
  matchesRule,
  reconcileSmartList,
  sortMembers,
  type SmartList,
  type SmartRule,
  type SmartListDraft,
  type SmartListUpdate,
  type SmartListConfigurationRepository,
  type FilterResult,
} from '@abs-toolbox/automation/smart-lists';
import { AbsRestError } from '@abs-toolbox/abs/rest';
import type { AbsServerService } from '../abs/server-service.js';
import { AbsSmartListItemGateway, bindSmartRule } from './gateway.js';
import { AbsCollectionTargetAdapter } from './collection-target.js';
import type { ToolboxMetrics } from '@abs-toolbox/automation/observability';

const reconcilePayloadSchema = z.object({
  smartListId: z.string().min(1),
  trigger: z.enum(['startup', 'socket-reconnect', 'manual', 'rule-change', 'target-drift']),
});

function missingReferences(rule: SmartRule, item: NormalizedLibraryItem): boolean {
  if (rule.type === 'group') return rule.children.some((child) => missingReferences(child, item));
  return (
    !!rule.predicate.valueId &&
    ((rule.predicate.field === 'author' && item.authorIds === undefined) ||
      (rule.predicate.field === 'series' && item.seriesIds === undefined))
  );
}

export class SmartListService {
  private readonly itemCache = new Map<string, Map<string, NormalizedLibraryItem>>();
  private readonly operations = new Map<string, Promise<void>>();
  private readonly subscriptions: Unsubscribe[] = [];

  constructor(
    private readonly repository: SmartListConfigurationRepository,
    private readonly serverService: AbsServerService,
    private readonly jobs: JobEngine,
    private readonly bus: DomainEventBus,
    private readonly metrics: ToolboxMetrics,
  ) {}

  start(): void {
    this.jobs.register('smart-list.reconcile', reconcilePayloadSchema, async (payload) => {
      await this.reconcile(payload.smartListId, payload.trigger);
    });
    this.subscriptions.push(
      this.bus.subscribe('abs.library.item.added', async (event) =>
        this.applyItem(event.serverId, event.item),
      ),
    );
    this.subscriptions.push(
      this.bus.subscribe('abs.library.item.updated', async (event) =>
        this.applyItem(event.serverId, event.item),
      ),
    );
    this.subscriptions.push(
      this.bus.subscribe('abs.library.item.removed', async (event) =>
        this.removeItem(event.serverId, event.libraryId, event.itemId),
      ),
    );
    this.subscriptions.push(
      this.bus.subscribe('abs.collection.updated', async (event) => {
        const list = await this.repository.findByTarget(event.serverId, event.collectionId);
        if (list) {
          await this.enqueue(list.id, 'target-drift');
        }
      }),
    );
    this.subscriptions.push(
      this.bus.subscribe('abs.collection.removed', async (event) => {
        const list = await this.repository.findByTarget(event.serverId, event.collectionId);
        if (list) {
          await this.repository.saveTarget(list.id, null, 'target-missing');
        }
      }),
    );
  }

  stop(): void {
    for (const unsubscribe of this.subscriptions.splice(0)) {
      unsubscribe();
    }
  }

  async enqueueStartup(): Promise<void> {
    for (const list of await this.repository.list()) {
      if (list.enabled) {
        await this.enqueue(list.id, 'startup');
      }
    }
  }

  async reconcileServer(serverId: string): Promise<void> {
    const cache = new Map<string, Promise<FilterResult>>();

    for (const list of await this.repository.list(serverId)) {
      if (list.enabled) {
        await this.reconcile(list.id, 'socket-reconnect', cache);
      }
    }
  }

  async reconcileSelected(serverId: string, ids: string[], trigger: string): Promise<void> {
    const cache = new Map<string, Promise<FilterResult>>();
    for (const list of await this.repository.list(serverId)) {
      if (list.enabled && ids.includes(list.id)) await this.reconcile(list.id, trigger, cache);
    }
  }

  async enqueue(
    id: string,
    trigger: 'startup' | 'socket-reconnect' | 'manual' | 'rule-change' | 'target-drift',
  ): Promise<void> {
    const list = await this.repository.get(id);
    if (list?.scanMode === 'manual' && trigger !== 'manual') return;
    await this.jobs.enqueue(
      'smart-list.reconcile',
      { smartListId: id, trigger },
      trigger === 'rule-change' ? {} : { dedupeKey: `smart-list-reconcile:${id}` },
    );
  }

  async remove(id: string, remove: () => Promise<boolean>): Promise<boolean> {
    return this.exclusive(id, async () => {
      const deleted = await remove();
      if (deleted) this.itemCache.delete(id);
      return deleted;
    });
  }

  async create(draft: SmartListDraft): Promise<SmartList> {
    if (draft.target.kind !== 'collection') {
      throw new Error('Smart Playlists are not enabled in V1');
    }
    const rest = await this.serverService.adminRestClient(draft.serverId);
    const rule = await bindSmartRule(draft.rule, rest, draft.target.libraryId);
    const list = await this.repository.create({ ...draft, rule });
    if (list.enabled) {
      await this.enqueue(list.id, 'rule-change');
    }
    return list;
  }

  async update(id: string, input: SmartListUpdate): Promise<SmartList | null> {
    return this.exclusive(id, async () => {
      const existing = await this.repository.get(id);
      if (!existing) return null;
      const rest = await this.serverService.adminRestClient(existing.serverId);
      const rule = await bindSmartRule(input.rule, rest, existing.target.libraryId);
      const list = await this.repository.update(id, { ...input, rule });
      if (!list) return null;
      this.itemCache.delete(id);
      if (list.enabled) await this.enqueue(id, 'rule-change');
      return list;
    });
  }

  async preview(draft: Pick<SmartListDraft, 'serverId' | 'target' | 'rule'>) {
    const rest = await this.serverService.adminRestClient(draft.serverId);
    const gateway = new AbsSmartListItemGateway(rest, (userId) =>
      this.serverService.userRestClient(draft.serverId, userId),
    );
    const rule = await bindSmartRule(draft.rule, rest, draft.target.libraryId);
    const result = await evaluatePlan(compilePlan(rule), draft.target, gateway);
    return {
      count: result.ids.size,
      items: [...result.items.values()]
        .slice(0, 20)
        .map((item) => ({ id: item.id, title: item.title })),
      leafCounts: [...result.leafCounts.values()],
    };
  }

  private async reconcile(
    id: string,
    trigger: string,
    cache = new Map<string, Promise<FilterResult>>(),
  ): Promise<void> {
    await this.exclusive(id, () => this.reconcileUnlocked(id, trigger, cache));
  }

  private async reconcileUnlocked(
    id: string,
    trigger: string,
    cache: Map<string, Promise<FilterResult>>,
  ): Promise<void> {
    let list = await this.repository.get(id);
    if (
      !list ||
      !list.enabled ||
      list.target.kind !== 'collection' ||
      (list.scanMode === 'manual' && trigger !== 'manual')
    ) {
      return;
    }
    const rest = await this.serverService.adminRestClient(list.serverId);
    const scopedServerId = list.serverId;
    const gateway = new AbsSmartListItemGateway(rest, (userId) =>
      this.serverService.userRestClient(scopedServerId, userId),
    );
    const adapter = new AbsCollectionTargetAdapter(rest);
    let result;
    const started = performance.now();
    try {
      const rule = await bindSmartRule(list.rule, rest, list.target.libraryId);
      if (JSON.stringify(rule) !== JSON.stringify(list.rule)) {
        const updated = await this.repository.update(list.id, {
          name: list.name,
          rule,
          order: list.order,
          enabled: list.enabled,
        });
        if (!updated) return;
        list = updated;
      }
      result = await reconcileSmartList(list, gateway, adapter, this.repository, cache);
    } catch (error) {
      if (error instanceof AbsRestError && error.status === 404 && list.absTargetId) {
        await this.repository.saveTarget(list.id, null, 'target-missing');
        result = await reconcileSmartList(
          { ...list, absTargetId: null },
          gateway,
          adapter,
          this.repository,
          cache,
        );
      } else {
        await this.repository.saveTarget(
          list.id,
          list.absTargetId,
          'error',
          error instanceof Error ? error.message : String(error),
        );
        this.metrics.smartListReconciliations.inc({ status: 'failed' });
        throw error;
      }
    }
    await this.repository.saveTarget(list.id, result.targetId, result.status);
    await this.repository.recordSync(list.id, trigger, result);
    this.metrics.smartListReconciliations.inc({ status: result.status });
    this.metrics.smartListReconciliationDuration.observe((performance.now() - started) / 1000);
    this.metrics.smartListItemsAdded.inc(result.addedCount);
    this.metrics.smartListItemsRemoved.inc(result.removedCount);
    this.metrics.setSmartListMembers(list.id, result.desiredCount);
    const evaluated = await evaluatePlan(compilePlan(list.rule), list.target, gateway, cache);
    this.itemCache.set(list.id, evaluated.items);
    await this.bus.publish({
      type: 'toolbox.smart-list.reconciled',
      serverId: list.serverId,
      smartListId: list.id,
      addedCount: result.addedCount,
      removedCount: result.removedCount,
      memberCount: result.desiredCount,
      occurredAt: new Date().toISOString(),
    });
  }

  private async applyItem(serverId: string, item: NormalizedLibraryItem): Promise<void> {
    for (const list of await this.repository.findEnabledForLibrary(serverId, item.libraryId)) {
      try {
        await this.exclusive(list.id, () => this.applyItemToList(list.id, serverId, item));
      } catch (error) {
        const current = await this.repository.get(list.id);
        if (current) {
          await this.repository.saveTarget(
            current.id,
            current.absTargetId,
            'error',
            error instanceof Error ? error.message : String(error),
          );
          await this.enqueue(current.id, 'target-drift');
        }
      }
    }
  }

  private async applyItemToList(
    id: string,
    serverId: string,
    item: NormalizedLibraryItem,
  ): Promise<void> {
    const list = await this.repository.get(id);
    if (!list?.enabled || list.target.kind !== 'collection') {
      return;
    }

    let evaluatedItem = item;
    if (missingReferences(list.rule, evaluatedItem)) {
      const rest = await this.serverService.adminRestClient(serverId);
      const cached = await this.serverService.cachedLibraryItem(serverId, item.id);
      const hydrated =
        cached && !missingReferences(list.rule, cached)
          ? cached
          : normalizeLibraryItem(await rest.libraryItem(item.id));
      if (
        !hydrated ||
        hydrated.libraryId !== list.target.libraryId ||
        missingReferences(list.rule, hydrated)
      )
        throw new Error(
          'ABS did not return the author and series references required by this rule',
        );
      evaluatedItem = hydrated;
    }
    const members = await this.repository.getMembership(list.id);
    const matches = matchesRule(list.rule, evaluatedItem);
    if (matches && !list.absTargetId && list.scanMode !== 'manual') {
      await this.enqueue(list.id, 'target-drift');
      return;
    }

    if (matches === members.has(item.id)) {
      return;
    }
    const rest = await this.serverService.adminRestClient(serverId);
    const adapter = new AbsCollectionTargetAdapter(rest);
    let targetId = list.absTargetId;
    if (matches) {
      if (!targetId) {
        targetId = await adapter.create(list, [...new Set([...members, item.id])]);
        await this.repository.saveTarget(
          list.id,
          targetId,
          list.scanMode === 'manual' && !list.lastReconciledAt ? 'pending' : 'up-to-date',
        );
      } else {
        await adapter.addMembers(targetId, [item.id]);
      }
      members.add(item.id);
      const cached = this.itemCache.get(list.id) ?? new Map();
      cached.set(item.id, evaluatedItem);
      this.itemCache.set(list.id, cached);
    } else {
      if (targetId) {
        await adapter.removeMembers(targetId, [item.id]);
      }
      members.delete(item.id);
      this.itemCache.get(list.id)?.delete(item.id);
    }
    await this.repository.saveMembership(list.id, members);
    this.metrics.setSmartListMembers(list.id, members.size);
    if (matches) {
      this.metrics.smartListItemsAdded.inc();
    } else {
      this.metrics.smartListItemsRemoved.inc();
    }
    const cached = this.itemCache.get(list.id);
    if (targetId && cached && [...members].every((id) => cached.has(id))) {
      await adapter.reorder(targetId, sortMembers(members, cached, list.order));
    } else {
      await this.enqueue(list.id, 'target-drift');
    }
  }

  private async removeItem(serverId: string, libraryId: string, itemId: string): Promise<void> {
    for (const list of await this.repository.findEnabledForLibrary(serverId, libraryId)) {
      await this.exclusive(list.id, () => this.removeItemFromList(list.id, serverId, itemId));
    }
  }

  private async removeItemFromList(id: string, serverId: string, itemId: string): Promise<void> {
    const list = await this.repository.get(id);
    if (!list?.enabled || list.target.kind !== 'collection') {
      return;
    }

    const members = await this.repository.getMembership(list.id);
    if (!members.has(itemId)) {
      return;
    }

    if (list.absTargetId) {
      await new AbsCollectionTargetAdapter(
        await this.serverService.adminRestClient(serverId),
      ).removeMembers(list.absTargetId, [itemId]);
    }
    members.delete(itemId);
    this.itemCache.get(list.id)?.delete(itemId);
    await this.repository.saveMembership(list.id, members);
    this.metrics.setSmartListMembers(list.id, members.size);
    this.metrics.smartListItemsRemoved.inc();
  }

  private async exclusive<T>(id: string, task: () => Promise<T>): Promise<T> {
    const previous = this.operations.get(id) ?? Promise.resolve();
    let release: () => void = () => undefined;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.operations.set(id, current);

    await previous;
    try {
      return await task();
    } finally {
      release();
      if (this.operations.get(id) === current) {
        this.operations.delete(id);
      }
    }
  }
}
