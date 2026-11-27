import { randomUUID } from 'node:crypto';
import type { Kysely, Selectable } from 'kysely';
import { z } from 'zod';
import { sql } from 'kysely';
import {
  scanModeSchema,
  libraryWatchInputSchema,
  libraryWatchUpdateSchema,
  libraryWatchSchema,
  watchMoveSchema,
  watchUserStateSchema,
} from '@abs-toolbox/contracts/api';
import type { LibraryWatchInput, LibraryWatchUpdate, WatchMove } from '@abs-toolbox/contracts/api';
import type { DB, LibraryWatchers, LibraryWatchMoves } from './db.generated.js';

function watcher(row: Selectable<LibraryWatchers>) {
  return libraryWatchSchema.parse({
    id: row.id,
    serverId: row.server_id,
    libraryId: row.library_id,
    libraryName: row.library_name,
    enabled: row.enabled === 1,
    transferUserData: row.transfer_user_data === 1,
    scanIntervalMinutes: row.scan_interval_minutes,
    scanMode: scanModeSchema.parse(row.scan_mode),
    createdAt: row.created_at,
    lastScanAt: row.last_scan_at,
    lastError: row.last_error,
    status: row.status,
    ambiguousCount: row.ambiguous_count,
  });
}
function move(row: Selectable<LibraryWatchMoves>) {
  return watchMoveSchema.parse({
    id: row.id,
    watcherId: row.watcher_id,
    sourceId: row.source_id,
    targetId: row.target_id,
    targetPresenceAt: row.target_presence_at,
    sourceLibraryId: row.source_library_id,
    targetLibraryId: row.target_library_id,
    sourceLibraryName: row.source_library_name,
    targetLibraryName: row.target_library_name,
    title: row.title,
    status: row.status,
    users: z.array(watchUserStateSchema).parse(JSON.parse(row.users_json)),
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

export class SqliteLibraryWatchRepository {
  constructor(private readonly db: Kysely<DB>) {}

  async list() {
    return (
      await this.db
        .selectFrom('library_watchers')
        .selectAll()
        .where('deleted_at', 'is', null)
        .orderBy('created_at')
        .execute()
    ).map(watcher);
  }
  async get(id: string) {
    const row = await this.db
      .selectFrom('library_watchers')
      .selectAll()
      .where('id', '=', id)
      .where('deleted_at', 'is', null)
      .executeTakeFirst();
    return row ? watcher(row) : null;
  }
  async create(input: LibraryWatchInput, libraryName: string) {
    const value = libraryWatchInputSchema.parse(input);
    const id = await this.db.transaction().execute(async (transaction) => {
      const archived = await transaction
        .selectFrom('library_watchers')
        .select('id')
        .where('server_id', '=', value.serverId)
        .where('library_id', '=', value.libraryId)
        .where('deleted_at', 'is not', null)
        .executeTakeFirst();
      const settings = {
        server_id: value.serverId,
        library_id: value.libraryId,
        library_name: libraryName,
        enabled: Number(value.enabled),
        transfer_user_data: Number(value.transferUserData),
        scan_interval_minutes: value.scanIntervalMinutes,
        scan_mode: value.scanMode,
        created_at: new Date().toISOString(),
        status: 'idle',
        last_scan_at: null,
        last_error: null,
        ambiguous_count: 0,
        deleted_at: null,
      };
      if (archived?.id) {
        await transaction
          .updateTable('library_watchers')
          .set(settings)
          .where('id', '=', archived.id)
          .execute();
        return archived.id;
      }
      const id = randomUUID();
      await transaction
        .insertInto('library_watchers')
        .values({ id, ...settings })
        .execute();
      return id;
    });
    return (await this.get(id))!;
  }
  async delete(id: string) {
    const result = await this.db
      .updateTable('library_watchers')
      .set({ enabled: 0, deleted_at: new Date().toISOString() })
      .where('id', '=', id)
      .where('deleted_at', 'is', null)
      .executeTakeFirst();
    return Number(result.numUpdatedRows) > 0;
  }
  async update(id: string, input: LibraryWatchUpdate) {
    const value = libraryWatchUpdateSchema.parse(input);
    await this.db
      .updateTable('library_watchers')
      .set({
        enabled: Number(value.enabled),
        transfer_user_data: Number(value.transferUserData),
        ...(value.scanMode !== undefined ? { scan_mode: value.scanMode } : {}),
        ...(value.scanIntervalMinutes !== undefined
          ? { scan_interval_minutes: value.scanIntervalMinutes }
          : {}),
      })
      .where('id', '=', id)
      .where('deleted_at', 'is', null)
      .execute();
    return this.get(id);
  }
  async scanState(
    id: string,
    status: 'idle' | 'queued' | 'scanning' | 'failed',
    error: string | null = null,
    ambiguousCount?: number,
    reconciled = true,
  ) {
    let query = this.db
      .updateTable('library_watchers')
      .set({
        status,
        last_error: error,
        ...(status === 'idle' && reconciled ? { last_scan_at: new Date().toISOString() } : {}),
        ...(ambiguousCount !== undefined ? { ambiguous_count: ambiguousCount } : {}),
      })
      .where('id', '=', id)
      .where('deleted_at', 'is', null);
    if (status === 'queued' && error === null) {
      query = query.where('status', '!=', 'scanning');
    }
    await query.execute();
  }
  async history(watcherId: string) {
    return (
      await this.db
        .selectFrom('library_watch_moves')
        .selectAll()
        .where('watcher_id', '=', watcherId)
        .orderBy('created_at', 'desc')
        .orderBy(sql`rowid`, 'desc')
        .execute()
    ).map(move);
  }
  async serverHistory(serverId: string) {
    const rows = await this.db
      .selectFrom('library_watch_moves')
      .innerJoin('library_watchers', 'library_watchers.id', 'library_watch_moves.watcher_id')
      .selectAll('library_watch_moves')
      .where('library_watchers.server_id', '=', serverId)
      .orderBy('library_watch_moves.created_at', 'desc')
      .orderBy(sql`library_watch_moves.rowid`, 'desc')
      .execute();

    return rows.map(move);
  }

  async saveMove(input: WatchMove): Promise<void> {
    const value = watchMoveSchema.parse(input);
    await this.db
      .insertInto('library_watch_moves')
      .values({
        id: value.id,
        watcher_id: value.watcherId,
        source_id: value.sourceId,
        target_id: value.targetId,
        target_presence_at: value.targetPresenceAt,
        source_library_id: value.sourceLibraryId,
        target_library_id: value.targetLibraryId,
        source_library_name: value.sourceLibraryName,
        target_library_name: value.targetLibraryName,
        title: value.title,
        status: value.status,
        users_json: JSON.stringify(value.users),
        error: value.error,
        created_at: value.createdAt,
        updated_at: new Date().toISOString(),
      })
      .onConflict((conflict) =>
        conflict.column('id').doUpdateSet({
          status: value.status,
          users_json: JSON.stringify(value.users),
          error: value.error,
          updated_at: new Date().toISOString(),
        }),
      )
      .execute();
  }
}
