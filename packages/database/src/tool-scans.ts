import type { Kysely } from 'kysely';
import { z } from 'zod';
import type { ScanTarget } from '@abs-toolbox/contracts/api';
import { scanSettingsSchema } from '@abs-toolbox/contracts/api';
import type { DB } from './db.generated.js';
import type { StoredToolScanRequest } from './types.js';

const reasonVersionsSchema = z.record(z.string(), z.number().int().nonnegative());
const reasons = [1, 2, 4];

export class SqliteToolScanRepository {
  constructor(private readonly db: Kysely<DB>) {}

  async targets(serverId?: string): Promise<ScanTarget[]> {
    let serverQuery = this.db.selectFrom('abs_servers').select('id');
    if (serverId) serverQuery = serverQuery.where('id', '=', serverId);
    const servers = await serverQuery.execute();
    const states = await this.db.selectFrom('tool_scan_state').selectAll().execute();
    const byTarget = new Map(
      states.map((state) => [`${state.server_id}:${state.kind}:${state.target_id}`, state]),
    );
    const settings = await this.db
      .selectFrom('app_settings')
      .select('value_json')
      .where('key', '=', 'conversion-scan-settings')
      .executeTakeFirst();
    const conversionSettings = scanSettingsSchema.parse(
      settings ? (JSON.parse(settings.value_json) as unknown) : {},
    );
    const policies = await this.db
      .selectFrom('conversion_policies')
      .select(['server_id'])
      .where('enabled', '=', 1)
      .execute();
    const result: ScanTarget[] = [];
    for (const server of servers) {
      if (
        !server.id ||
        !policies.some((policy) => !policy.server_id || policy.server_id === server.id)
      )
        continue;
      const state = byTarget.get(`${server.id}:conversion:all`);
      result.push({
        kind: 'conversion',
        id: 'all',
        serverId: server.id,
        ...conversionSettings,
        lastScanAt: state?.last_scan_at ?? null,
        requestVersion: state?.request_version ?? 0,
      });
    }
    for (const kind of ['smart-list', 'library-watch'] as const) {
      const table = kind === 'smart-list' ? 'smart_lists' : 'library_watchers';
      let query = this.db
        .selectFrom(table)
        .select(['id', 'server_id', 'scan_mode', 'scan_interval_minutes'])
        .where('enabled', '=', 1);
      if (table === 'library_watchers') query = query.where('deleted_at', 'is', null);
      if (serverId) query = query.where('server_id', '=', serverId);
      for (const row of await query.execute()) {
        if (!row.id) continue;
        const state = byTarget.get(`${row.server_id}:${kind}:${row.id}`);
        result.push({
          kind,
          id: row.id,
          serverId: row.server_id,
          ...scanSettingsSchema.parse({
            scanMode: row.scan_mode,
            scanIntervalMinutes: row.scan_interval_minutes,
          }),
          lastScanAt: state?.last_scan_at ?? null,
          requestVersion: state?.request_version ?? 0,
        });
      }
    }
    return result;
  }

  async request(serverId: string, reason: number) {
    await this.db.transaction().execute(async (transaction) => {
      const existing = await transaction
        .selectFrom('tool_scan_requests')
        .selectAll()
        .where('server_id', '=', serverId)
        .executeTakeFirst();
      const state = await transaction
        .selectFrom('tool_scan_state')
        .select((builder) => builder.fn.max<number>('request_version').as('version'))
        .where('server_id', '=', serverId)
        .executeTakeFirst();
      const version = Math.max(existing?.version ?? 0, Number(state?.version ?? 0)) + 1;
      const versions = reasonVersionsSchema.parse(
        existing ? (JSON.parse(existing.versions_json) as unknown) : {},
      );
      for (const bit of reasons) {
        if (reason & bit) versions[String(bit)] = version;
      }
      await transaction
        .insertInto('tool_scan_requests')
        .values({
          server_id: serverId,
          reasons: (existing?.reasons ?? 0) | reason,
          version,
          versions_json: JSON.stringify(versions),
        })
        .onConflict((conflict) =>
          conflict.column('server_id').doUpdateSet({
            reasons: (existing?.reasons ?? 0) | reason,
            version,
            versions_json: JSON.stringify(versions),
          }),
        )
        .execute();
    });
  }

  async pending(): Promise<StoredToolScanRequest[]> {
    const rows = await this.db.selectFrom('tool_scan_requests').selectAll().execute();
    return rows.map((row) => ({
      server_id: row.server_id,
      reasons: row.reasons,
      version: row.version,
      reasonVersions: reasonVersionsSchema.parse(JSON.parse(row.versions_json) as unknown),
    }));
  }

  async completed(target: ScanTarget, version: number, startedAt: string) {
    await this.db
      .insertInto('tool_scan_state')
      .values({
        server_id: target.serverId,
        kind: target.kind,
        target_id: target.id,
        last_scan_at: startedAt,
        request_version: version,
      })
      .onConflict((conflict) =>
        conflict
          .columns(['server_id', 'kind', 'target_id'])
          .doUpdateSet({ last_scan_at: startedAt, request_version: version }),
      )
      .execute();
  }

  async acknowledge(serverId: string, version: number) {
    await this.db.transaction().execute(async (transaction) => {
      const request = await transaction
        .selectFrom('tool_scan_requests')
        .selectAll()
        .where('server_id', '=', serverId)
        .executeTakeFirst();
      if (!request) return;
      const versions = reasonVersionsSchema.parse(JSON.parse(request.versions_json) as unknown);
      const remaining = reasons.reduce(
        (mask, reason) =>
          request.reasons & reason && (versions[String(reason)] ?? 0) > version
            ? mask | reason
            : mask,
        0,
      );
      if (remaining)
        await transaction
          .updateTable('tool_scan_requests')
          .set({ reasons: remaining })
          .where('server_id', '=', serverId)
          .execute();
      else
        await transaction
          .deleteFrom('tool_scan_requests')
          .where('server_id', '=', serverId)
          .execute();
    });
  }
}
