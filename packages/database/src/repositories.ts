import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import type { DB } from './db.generated.js';
import type { StoredAbsServer, JobSummary } from './types.js';
import type { Job, JobStore, EnqueueOptions, EnqueueResult } from '@abs-toolbox/automation/jobs';

export class SqliteServerRepository {
  constructor(private readonly db: Kysely<DB>) {}

  async list(): Promise<StoredAbsServer[]> {
    const rows = await this.db.selectFrom('abs_servers').selectAll().orderBy('name').execute();
    return rows.map((row) => ({
      id: row.id ?? '',
      name: row.name,
      url: row.url,
      adminSecretId: row.admin_secret_id,
      adminAbsUserId: row.admin_abs_user_id,
      reconciliationRequired: row.reconciliation_required === 1,
    }));
  }

  async get(id: string): Promise<StoredAbsServer | null> {
    const row = await this.db
      .selectFrom('abs_servers')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    return row
      ? {
          id: row.id ?? '',
          name: row.name,
          url: row.url,
          adminSecretId: row.admin_secret_id,
          adminAbsUserId: row.admin_abs_user_id,
          reconciliationRequired: row.reconciliation_required === 1,
        }
      : null;
  }

  async create(input: {
    name: string;
    url: string;
    adminSecretId: string;
    adminAbsUserId: string;
  }): Promise<StoredAbsServer> {
    const now = new Date().toISOString();
    const id = randomUUID();
    await this.db
      .insertInto('abs_servers')
      .values({
        id,
        name: input.name,
        url: input.url,
        admin_secret_id: input.adminSecretId,
        admin_abs_user_id: input.adminAbsUserId,
        capture_mode: 'disabled',
        reconciliation_required: 1,
        created_at: now,
        updated_at: now,
      })
      .execute();
    return {
      id,
      name: input.name,
      url: input.url,
      adminSecretId: input.adminSecretId,
      adminAbsUserId: input.adminAbsUserId,
      reconciliationRequired: true,
    };
  }

  async update(
    id: string,
    input: {
      name: string;
      url: string;
      adminSecretId: string;
      adminAbsUserId: string | null;
      reconnect: boolean;
    },
  ): Promise<StoredAbsServer | null> {
    const result = await this.db
      .updateTable('abs_servers')
      .set({
        name: input.name,
        url: input.url,
        admin_secret_id: input.adminSecretId,
        admin_abs_user_id: input.adminAbsUserId,
        ...(input.reconnect ? { reconciliation_required: 1 } : {}),
        updated_at: new Date().toISOString(),
      })
      .where('id', '=', id)
      .executeTakeFirst();

    return Number(result.numUpdatedRows) > 0 ? this.get(id) : null;
  }

  async setReconciliationRequired(id: string, required: boolean): Promise<void> {
    await this.db
      .updateTable('abs_servers')
      .set({ reconciliation_required: required ? 1 : 0, updated_at: new Date().toISOString() })
      .where('id', '=', id)
      .execute();
  }
}

export class SqliteJobRepository implements JobStore {
  constructor(private readonly db: Kysely<DB>) {}

  async enqueue(
    kind: string,
    payload: unknown,
    options: EnqueueOptions = {},
  ): Promise<EnqueueResult> {
    const now = new Date().toISOString();
    const id = randomUUID();
    const row = {
      id,
      kind,
      status: 'queued',
      payload_json: JSON.stringify(payload) ?? 'null',
      dedupe_key: options.dedupeKey ?? null,
      attempt: 0,
      max_attempts: options.maxAttempts ?? 3,
      run_after: (options.runAfter ?? new Date()).toISOString(),
      lease_until: null,
      error: null,
      created_at: now,
      updated_at: now,
    };
    try {
      await this.db.insertInto('jobs').values(row).execute();
      return { id, created: true };
    } catch (error) {
      if (!options.dedupeKey) {
        throw error;
      }
      const existing = await this.db
        .selectFrom('jobs')
        .select(['id', 'status'])
        .where('dedupe_key', '=', options.dedupeKey)
        .where('status', 'in', ['queued', 'running'])
        .executeTakeFirst();
      if (existing?.id) {
        if (options.expediteExisting && existing.status === 'queued') {
          await this.db
            .updateTable('jobs')
            .set({ run_after: row.run_after, updated_at: now })
            .where('id', '=', existing.id)
            .where('run_after', '>', row.run_after)
            .execute();
        }

        return { id: existing.id, created: false };
      }
      throw error;
    }
  }

  async claimNext(now: Date, leaseMilliseconds: number): Promise<Job | null> {
    const nowIso = now.toISOString();
    return this.db.transaction().execute(async (trx) => {
      const row = await trx
        .selectFrom('jobs')
        .selectAll()
        .where((eb) =>
          eb.or([
            eb.and([eb('status', '=', 'queued'), eb('run_after', '<=', nowIso)]),
            eb.and([eb('status', '=', 'running'), eb('lease_until', '<=', nowIso)]),
          ]),
        )
        .orderBy('run_after')
        .executeTakeFirst();
      if (!row?.id) {
        return null;
      }
      const leaseUntil = new Date(now.getTime() + leaseMilliseconds).toISOString();
      await trx
        .updateTable('jobs')
        .set({
          status: 'running',
          attempt: sql<number>`attempt + 1`,
          lease_until: leaseUntil,
          updated_at: nowIso,
        })
        .where('id', '=', row.id)
        .execute();
      const payload: unknown = JSON.parse(row.payload_json);
      return {
        id: row.id,
        kind: row.kind,
        payload,
        status: 'running',
        attempt: row.attempt + 1,
        maxAttempts: row.max_attempts,
        runAfter: row.run_after,
        leaseUntil,
        error: row.error,
      };
    });
  }

  async succeed(id: string): Promise<void> {
    await this.db
      .updateTable('jobs')
      .set({
        status: 'succeeded',
        lease_until: null,
        error: null,
        updated_at: new Date().toISOString(),
      })
      .where('id', '=', id)
      .execute();
  }

  async failOrRetry(id: string, error: string, retryAt: Date): Promise<void> {
    const row = await this.db
      .selectFrom('jobs')
      .select(['attempt', 'max_attempts'])
      .where('id', '=', id)
      .executeTakeFirst();
    if (!row) {
      return;
    }
    const failed = row.attempt >= row.max_attempts;
    await this.db
      .updateTable('jobs')
      .set({
        status: failed ? 'failed' : 'queued',
        lease_until: null,
        run_after: retryAt.toISOString(),
        error: error.slice(0, 2000),
        updated_at: new Date().toISOString(),
      })
      .where('id', '=', id)
      .execute();
  }

  async failPermanent(id: string, error: string): Promise<void> {
    await this.db
      .updateTable('jobs')
      .set({
        status: 'failed',
        lease_until: null,
        error: error.slice(0, 2000),
        updated_at: new Date().toISOString(),
      })
      .where('id', '=', id)
      .execute();
  }

  async defer(id: string, runAfter: Date): Promise<void> {
    await this.db
      .updateTable('jobs')
      .set({
        status: 'queued',
        attempt: sql<number>`max(0, attempt - 1)`,
        run_after: runAfter.toISOString(),
        lease_until: null,
        updated_at: new Date().toISOString(),
      })
      .where('id', '=', id)
      .execute();
  }

  async renewLease(id: string, leaseUntil: Date): Promise<void> {
    await this.db
      .updateTable('jobs')
      .set({ lease_until: leaseUntil.toISOString(), updated_at: new Date().toISOString() })
      .where('id', '=', id)
      .where('status', '=', 'running')
      .execute();
  }

  async nextDueAt(): Promise<Date | null> {
    const queued = await this.db
      .selectFrom('jobs')
      .select('run_after')
      .where('status', '=', 'queued')
      .orderBy('run_after')
      .executeTakeFirst();
    const running = await this.db
      .selectFrom('jobs')
      .select('lease_until')
      .where('status', '=', 'running')
      .where('lease_until', 'is not', null)
      .orderBy('lease_until')
      .executeTakeFirst();
    const dates = [queued?.run_after, running?.lease_until].filter(
      (value): value is string => typeof value === 'string',
    );
    return dates.length
      ? new Date(Math.min(...dates.map((value) => new Date(value).getTime())))
      : null;
  }

  async listRecent(limit = 100): Promise<JobSummary[]> {
    const rows = await this.db
      .selectFrom('jobs')
      .select([
        'id',
        'kind',
        'status',
        'attempt',
        'max_attempts',
        'run_after',
        'error',
        'created_at',
        'updated_at',
      ])
      .orderBy('created_at', 'desc')
      .limit(limit)
      .execute();
    return rows.map((row) => ({
      id: row.id ?? '',
      kind: row.kind,
      status: row.status,
      attempt: row.attempt,
      maxAttempts: row.max_attempts,
      runAfter: row.run_after,
      error: row.error,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  async countByStatus(): Promise<Record<string, number>> {
    const rows = await this.db
      .selectFrom('jobs')
      .select(['status', ({ fn }) => fn.count<number>('id').as('count')])
      .groupBy('status')
      .execute();

    return Object.fromEntries(rows.map((row) => [row.status, Number(row.count)]));
  }
}
