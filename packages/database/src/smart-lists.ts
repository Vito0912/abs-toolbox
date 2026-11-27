import { scanSettingsSchema } from '@abs-toolbox/contracts/api';
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { DB } from './db.generated.js';
import type { SmartListRow } from './types.js';
import {
  smartRuleSchema,
  smartListOrderSchema,
  type SmartList,
  type SmartListDraft,
  type SmartListUpdate,
  type SmartListSyncRun,
  type SmartListConfigurationRepository,
  type ReconcileResult,
} from '@abs-toolbox/automation/smart-lists';

export class SqliteSmartListRepository implements SmartListConfigurationRepository {
  constructor(private readonly db: Kysely<DB>) {}

  private decode(row: SmartListRow): SmartList {
    const raw: unknown = JSON.parse(row.rule_tree_json);
    const target =
      row.target_kind === 'collection'
        ? { kind: 'collection' as const, libraryId: row.library_id }
        : row.target_kind === 'playlist' && row.owner_abs_user_id
          ? {
              kind: 'playlist' as const,
              libraryId: row.library_id,
              ownerUserId: row.owner_abs_user_id,
            }
          : null;
    if (!target || !row.id) {
      throw new Error('Invalid Smart List target in database');
    }
    return {
      id: row.id,
      serverId: row.server_id,
      name: row.name,
      target,
      rule: smartRuleSchema.parse(raw),
      order: smartListOrderSchema.parse({ field: row.order_field, direction: row.order_direction }),
      enabled: row.enabled === 1,
      ...scanSettingsSchema.parse({
        scanMode: row.scan_mode,
        scanIntervalMinutes: row.scan_interval_minutes,
      }),
      absTargetId: row.abs_target_id,
      status: row.status,
      lastReconciledAt: row.last_reconciled_at,
      lastError: row.last_error,
    };
  }

  async delete(id: string): Promise<boolean> {
    const result = await this.db.deleteFrom('smart_lists').where('id', '=', id).executeTakeFirst();
    return result.numDeletedRows > 0n;
  }

  async create(draft: SmartListDraft): Promise<SmartList> {
    const id = randomUUID();
    const now = new Date().toISOString();
    const settings = scanSettingsSchema.parse(draft);
    const rule = smartRuleSchema.parse(draft.rule);
    const order = smartListOrderSchema.parse(draft.order);
    await this.db
      .insertInto('smart_lists')
      .values({
        id,
        server_id: draft.serverId,
        library_id: draft.target.libraryId,
        target_kind: draft.target.kind,
        owner_abs_user_id: draft.target.kind === 'playlist' ? draft.target.ownerUserId : null,
        name: draft.name,
        description: null,
        enabled: draft.enabled ? 1 : 0,
        scan_mode: settings.scanMode,
        scan_interval_minutes: settings.scanIntervalMinutes,
        rule_tree_json: JSON.stringify(rule),
        order_field: order.field,
        order_direction: order.direction,
        abs_target_id: null,
        status: 'pending',
        last_reconciled_at: null,
        last_error: null,
        created_at: now,
        updated_at: now,
      })
      .execute();
    return {
      ...draft,
      ...settings,
      id,
      rule,
      order,
      absTargetId: null,
      status: 'pending',
      lastReconciledAt: null,
      lastError: null,
    };
  }

  async update(id: string, input: SmartListUpdate): Promise<SmartList | null> {
    const current = await this.get(id);
    if (!current) {
      return null;
    }

    const settings = scanSettingsSchema.parse({
      scanMode: input.scanMode ?? current.scanMode,
      scanIntervalMinutes: input.scanIntervalMinutes ?? current.scanIntervalMinutes,
    });
    const rule = smartRuleSchema.parse(input.rule);
    const order = smartListOrderSchema.parse(input.order);
    await this.db
      .updateTable('smart_lists')
      .set({
        name: input.name,
        enabled: input.enabled ? 1 : 0,
        scan_mode: settings.scanMode,
        scan_interval_minutes: settings.scanIntervalMinutes,
        rule_tree_json: JSON.stringify(rule),
        order_field: order.field,
        order_direction: order.direction,
        status: input.enabled ? 'pending' : 'disabled',
        updated_at: new Date().toISOString(),
      })
      .where('id', '=', id)
      .execute();

    return this.get(id);
  }

  async history(id: string): Promise<SmartListSyncRun[]> {
    const rows = await this.db
      .selectFrom('smart_list_sync_runs')
      .selectAll()
      .where('smart_list_id', '=', id)
      .orderBy('started_at', 'desc')
      .limit(100)
      .execute();

    return rows.map((row) => ({
      id: row.id ?? '',
      trigger: row.trigger,
      status: row.status,
      desiredCount: row.desired_count,
      actualBeforeCount: row.actual_before_count,
      addedCount: row.added_count,
      removedCount: row.removed_count,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      error: row.error,
    }));
  }

  async get(id: string): Promise<SmartList | null> {
    const row = await this.db
      .selectFrom('smart_lists')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    return row ? this.decode(row) : null;
  }

  async list(serverId?: string): Promise<SmartList[]> {
    let query = this.db.selectFrom('smart_lists').selectAll();
    if (serverId) {
      query = query.where('server_id', '=', serverId);
    }
    return (await query.orderBy('name').execute()).map((row) => this.decode(row));
  }

  async findEnabledForLibrary(serverId: string, libraryId: string): Promise<SmartList[]> {
    const rows = await this.db
      .selectFrom('smart_lists')
      .selectAll()
      .where('server_id', '=', serverId)
      .where('library_id', '=', libraryId)
      .where('enabled', '=', 1)
      .execute();
    return rows.map((row) => this.decode(row));
  }

  async findByTarget(serverId: string, targetId: string): Promise<SmartList | null> {
    const row = await this.db
      .selectFrom('smart_lists')
      .selectAll()
      .where('server_id', '=', serverId)
      .where('abs_target_id', '=', targetId)
      .executeTakeFirst();
    return row ? this.decode(row) : null;
  }

  async getMembership(id: string): Promise<Set<string>> {
    const rows = await this.db
      .selectFrom('smart_list_memberships')
      .select('library_item_id')
      .where('smart_list_id', '=', id)
      .execute();
    return new Set(rows.map((row) => row.library_item_id));
  }

  async saveMembership(id: string, members: ReadonlySet<string>): Promise<void> {
    const now = new Date().toISOString();
    await this.db.transaction().execute(async (trx) => {
      const existing = await trx
        .selectFrom('smart_list_memberships')
        .select('library_item_id')
        .where('smart_list_id', '=', id)
        .execute();
      const removed = existing
        .map((row) => row.library_item_id)
        .filter((itemId) => !members.has(itemId));
      if (removed.length) {
        await trx
          .deleteFrom('smart_list_memberships')
          .where('smart_list_id', '=', id)
          .where('library_item_id', 'in', removed)
          .execute();
      }
      for (const itemId of members) {
        await trx
          .insertInto('smart_list_memberships')
          .values({
            smart_list_id: id,
            library_item_id: itemId,
            first_matched_at: now,
            last_confirmed_at: now,
          })
          .onConflict((conflict) =>
            conflict
              .columns(['smart_list_id', 'library_item_id'])
              .doUpdateSet({ last_confirmed_at: now }),
          )
          .execute();
      }
    });
  }

  async saveTarget(
    id: string,
    targetId: string | null,
    status: string,
    error: string | null = null,
  ): Promise<void> {
    const now = new Date().toISOString();
    await this.db
      .updateTable('smart_lists')
      .set({
        abs_target_id: targetId,
        status,
        last_error: error,
        last_reconciled_at: now,
        updated_at: now,
      })
      .where('id', '=', id)
      .execute();
  }

  async recordSync(id: string, trigger: string, result: ReconcileResult): Promise<void> {
    const now = new Date().toISOString();
    await this.db
      .insertInto('smart_list_sync_runs')
      .values({
        id: randomUUID(),
        smart_list_id: id,
        trigger,
        status: result.status,
        desired_count: result.desiredCount,
        actual_before_count: result.actualBeforeCount,
        added_count: result.addedCount,
        removed_count: result.removedCount,
        started_at: now,
        finished_at: now,
        error: null,
      })
      .execute();
  }
}
