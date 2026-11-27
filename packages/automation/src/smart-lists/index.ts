import type { NormalizedLibraryItem } from '@abs-toolbox/contracts/domain';
import { evaluateRule, intersect, union } from '../rules/index.js';
import type {
  SmartPredicate,
  SmartRule,
  SmartListTarget,
  SmartListOrder,
  SmartList,
  SmartListRepository,
  SmartListTargetAdapter,
  ItemSetPlan,
  FilterResult,
  SmartListItemGateway,
  PlanResult,
  ReconcileResult,
} from './types.js';
export type {
  SmartPredicate,
  SmartRule,
  SmartListTarget,
  SmartListOrder,
  SmartList,
  SmartListRepository,
  SmartListConfigurationRepository,
  SmartListDraft,
  SmartListUpdate,
  SmartListSyncRun,
  SmartListTargetAdapter,
  ItemSetPlan,
  FilterResult,
  SmartListItemGateway,
  PlanResult,
  ReconcileResult,
} from './types.js';
export {
  smartPredicateSchema,
  smartRuleSchema,
  smartListTargetSchema,
  smartListOrderSchema,
} from './schemas.js';

export function compilePlan(rule: SmartRule): ItemSetPlan {
  return rule.type === 'predicate'
    ? { type: 'filter', predicate: rule.predicate }
    : {
        type: rule.operator === 'and' ? 'intersection' : 'union',
        children: rule.children.map(compilePlan),
      };
}

export function predicateKey(predicate: SmartPredicate): string {
  return JSON.stringify([
    predicate.field,
    predicate.operator,
    predicate.valueId ?? predicate.value,
  ]);
}

export async function evaluatePlan(
  plan: ItemSetPlan,
  target: SmartListTarget,
  gateway: SmartListItemGateway,
  cache = new Map<string, Promise<FilterResult>>(),
): Promise<PlanResult> {
  if (plan.type === 'filter') {
    const key = JSON.stringify([
      target.kind,
      target.libraryId,
      target.kind === 'playlist' ? target.ownerUserId : null,
      predicateKey(plan.predicate),
    ]);
    let request = cache.get(key);
    if (!request) {
      request = gateway.filter(plan.predicate, target);
      cache.set(key, request);
    }
    const result = await request;
    return { ids: result.ids, items: result.items, leafCounts: new Map([[key, result.ids.size]]) };
  }
  const results = await Promise.all(
    plan.children.map((child) => evaluatePlan(child, target, gateway, cache)),
  );
  const ids =
    plan.type === 'intersection'
      ? intersect(results.map((r) => r.ids))
      : union(results.map((r) => r.ids));
  const items = new Map<string, NormalizedLibraryItem>();
  const leafCounts = new Map<string, number>();
  for (const result of results) {
    for (const [id, item] of result.items) {
      if (ids.has(id)) {
        items.set(id, item);
      }
    }
    for (const [key, count] of result.leafCounts) {
      leafCounts.set(key, count);
    }
  }
  return { ids, items, leafCounts };
}

export function matchesPredicate(predicate: SmartPredicate, item: NormalizedLibraryItem): boolean {
  const fieldValues: Record<SmartPredicate['field'], string[]> = {
    author: item.authors,
    narrator: item.narrators,
    genre: item.genres,
    tag: item.tags,
    series: item.series,
    publisher: item.publisher ? [item.publisher] : [],
    language: item.language ? [item.language] : [],
    publishedDecade:
      item.publishedYear === null ? [] : [`${Math.floor(item.publishedYear / 10) * 10}s`],
  };
  const ids =
    predicate.field === 'author'
      ? item.authorIds
      : predicate.field === 'series'
        ? item.seriesIds
        : undefined;
  if (predicate.valueId && ids !== undefined) {
    const found = ids.includes(predicate.valueId);
    return predicate.operator === 'is' ? found : !found;
  }
  const found = fieldValues[predicate.field].some(
    (value) => value.toLocaleLowerCase() === predicate.value.toLocaleLowerCase(),
  );
  return predicate.operator === 'is' ? found : !found;
}

export function matchesRule(rule: SmartRule, item: NormalizedLibraryItem): boolean {
  return evaluateRule(rule, item, matchesPredicate);
}

export function sortMembers(
  ids: Iterable<string>,
  items: ReadonlyMap<string, NormalizedLibraryItem>,
  order: SmartListOrder,
): string[] {
  const value = (item: NormalizedLibraryItem | undefined): string | number => {
    if (!item) {
      return '';
    }
    switch (order.field) {
      case 'title':
        return item.title;
      case 'author':
        return item.authors[0] ?? '';
      case 'series':
        return item.series[0] ?? '';
      case 'publishedYear':
        return item.publishedYear ?? -1;
      case 'addedAt':
        return item.addedAt ?? '';
    }
  };
  const direction = order.direction === 'asc' ? 1 : -1;
  return [...ids].sort((a, b) => {
    const left = value(items.get(a));
    const right = value(items.get(b));
    const comparison =
      typeof left === 'number' && typeof right === 'number'
        ? left - right
        : String(left).localeCompare(String(right));
    return comparison * direction || a.localeCompare(b);
  });
}

export async function reconcileSmartList(
  list: SmartList,
  gateway: SmartListItemGateway,
  adapter: SmartListTargetAdapter,
  repository: SmartListRepository,
  cache?: Map<string, Promise<FilterResult>>,
): Promise<ReconcileResult> {
  const desired = await evaluatePlan(compilePlan(list.rule), list.target, gateway, cache);
  const actual = list.absTargetId ? await adapter.loadMembers(list.absTargetId) : new Set<string>();
  const add = [...desired.ids].filter((id) => !actual.has(id));
  const remove = [...actual].filter((id) => !desired.ids.has(id));
  if (!list.absTargetId && desired.ids.size === 0 && list.target.kind === 'collection') {
    await repository.saveMembership(list.id, desired.ids);
    return {
      status: 'waiting-for-first-match',
      targetId: null,
      desiredCount: 0,
      actualBeforeCount: 0,
      addedCount: 0,
      removedCount: 0,
    };
  }
  let targetId = list.absTargetId;
  if (!targetId) {
    targetId = await adapter.create(list, sortMembers(desired.ids, desired.items, list.order));
  } else {
    if (remove.length) {
      await adapter.removeMembers(targetId, remove);
    }
    if (add.length) {
      await adapter.addMembers(targetId, add);
    }
    if (remove.length || add.length) {
      await adapter.reorder(targetId, sortMembers(desired.ids, desired.items, list.order));
    }
  }
  await repository.saveMembership(list.id, desired.ids);
  return {
    status: 'up-to-date',
    targetId,
    desiredCount: desired.ids.size,
    actualBeforeCount: actual.size,
    addedCount: add.length,
    removedCount: remove.length,
  };
}
