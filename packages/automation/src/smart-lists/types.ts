import type { ScanSettings } from '@abs-toolbox/contracts/api';
import type { z } from 'zod';
import type { NormalizedLibraryItem } from '@abs-toolbox/contracts/domain';
import type { RuleNode } from '../rules/types.js';
import type {
  smartPredicateSchema,
  smartListTargetSchema,
  smartListOrderSchema,
} from './schemas.js';

export type SmartPredicate = z.infer<typeof smartPredicateSchema>;
export type SmartRule = RuleNode<SmartPredicate>;
export type SmartListTarget = z.infer<typeof smartListTargetSchema>;
export type SmartListOrder = z.infer<typeof smartListOrderSchema>;

export interface SmartList extends ScanSettings {
  id: string;
  serverId: string;
  name: string;
  target: SmartListTarget;
  rule: SmartRule;
  order: SmartListOrder;
  enabled: boolean;
  absTargetId: string | null;
  status: string;
  lastReconciledAt: string | null;
  lastError: string | null;
}

export interface SmartListRepository {
  get(id: string): Promise<SmartList | null>;
  findEnabledForLibrary(serverId: string, libraryId: string): Promise<SmartList[]>;
  saveMembership(id: string, members: ReadonlySet<string>): Promise<void>;
  getMembership(id: string): Promise<Set<string>>;
}

export interface SmartListDraft extends ScanSettings {
  serverId: string;
  name: string;
  target: SmartListTarget;
  rule: SmartRule;
  order: SmartListOrder;
  enabled: boolean;
}

export interface SmartListUpdate extends ScanSettings {
  name: string;
  rule: SmartRule;
  order: SmartListOrder;
  enabled: boolean;
}

export interface SmartListSyncRun {
  id: string;
  trigger: string;
  status: string;
  desiredCount: number | null;
  actualBeforeCount: number | null;
  addedCount: number | null;
  removedCount: number | null;
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
}

export interface SmartListConfigurationRepository extends SmartListRepository {
  create(draft: SmartListDraft): Promise<SmartList>;
  update(id: string, input: SmartListUpdate): Promise<SmartList | null>;
  list(serverId?: string): Promise<SmartList[]>;
  history(id: string): Promise<SmartListSyncRun[]>;
  findByTarget(serverId: string, targetId: string): Promise<SmartList | null>;
  saveTarget(
    id: string,
    targetId: string | null,
    status: string,
    error?: string | null,
  ): Promise<void>;
  recordSync(id: string, trigger: string, result: ReconcileResult): Promise<void>;
}

export interface SmartListTargetAdapter {
  loadMembers(targetId: string): Promise<Set<string>>;
  create(definition: SmartList, firstMembers: string[]): Promise<string>;
  addMembers(targetId: string, itemIds: string[]): Promise<void>;
  removeMembers(targetId: string, itemIds: string[]): Promise<void>;
  reorder(targetId: string, orderedItemIds: string[]): Promise<void>;
}

export type ItemSetPlan =
  | { type: 'filter'; predicate: SmartPredicate }
  | { type: 'intersection' | 'union'; children: ItemSetPlan[] };

export interface FilterResult {
  ids: Set<string>;
  items: Map<string, NormalizedLibraryItem>;
}

export interface SmartListItemGateway {
  filter(predicate: SmartPredicate, target: SmartListTarget): Promise<FilterResult>;
  getItem(itemId: string): Promise<NormalizedLibraryItem | null>;
}

export interface PlanResult extends FilterResult {
  leafCounts: Map<string, number>;
}

export interface ReconcileResult {
  status: 'waiting-for-first-match' | 'up-to-date';
  targetId: string | null;
  desiredCount: number;
  actualBeforeCount: number;
  addedCount: number;
  removedCount: number;
}
