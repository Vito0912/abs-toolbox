import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import type { DB } from './db.generated.js';
import type { UserMediaProgress } from './types.js';

export class SqliteUserProgressRepository {
  constructor(private readonly db: Kysely<DB>) {}

  async baseline(
    serverId: string,
    userId: string,
    records: readonly UserMediaProgress[],
  ): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      for (const record of records) {
        await trx
          .insertInto('abs_user_media_state')
          .values({
            server_id: serverId,
            user_id: userId,
            library_item_id: record.itemId,
            episode_id: record.episodeId ?? '',
            progress: record.progress,
            current_time: record.currentTime,
            duration: record.duration,
            is_finished: record.isFinished ? 1 : 0,
            source_updated_at: record.sourceUpdatedAt,
            updated_at: new Date().toISOString(),
          })
          .onConflict((oc) =>
            oc
              .columns(['server_id', 'user_id', 'library_item_id', 'episode_id'])
              .doUpdateSet({
                progress: record.progress,
                current_time: record.currentTime,
                duration: record.duration,
                is_finished: record.isFinished ? 1 : 0,
                source_updated_at: record.sourceUpdatedAt,
                updated_at: new Date().toISOString(),
              })
              .where(
                sql<boolean>`COALESCE(excluded.source_updated_at, '') > COALESCE(abs_user_media_state.source_updated_at, '')`,
              ),
          )
          .execute();
      }
    });
  }

  async update(serverId: string, userId: string, record: UserMediaProgress): Promise<boolean> {
    return this.db.transaction().execute(async (trx) => {
      const episodeId = record.episodeId ?? '';
      const existing = await trx
        .selectFrom('abs_user_media_state')
        .select(['is_finished', 'source_updated_at'])
        .where('server_id', '=', serverId)
        .where('user_id', '=', userId)
        .where('library_item_id', '=', record.itemId)
        .where('episode_id', '=', episodeId)
        .executeTakeFirst();
      if (
        existing?.source_updated_at &&
        record.sourceUpdatedAt &&
        existing.source_updated_at >= record.sourceUpdatedAt
      ) {
        return false;
      }
      await trx
        .insertInto('abs_user_media_state')
        .values({
          server_id: serverId,
          user_id: userId,
          library_item_id: record.itemId,
          episode_id: episodeId,
          progress: record.progress,
          current_time: record.currentTime,
          duration: record.duration,
          is_finished: record.isFinished ? 1 : 0,
          source_updated_at: record.sourceUpdatedAt,
          updated_at: new Date().toISOString(),
        })
        .onConflict((oc) =>
          oc.columns(['server_id', 'user_id', 'library_item_id', 'episode_id']).doUpdateSet({
            progress: record.progress,
            current_time: record.currentTime,
            duration: record.duration,
            is_finished: record.isFinished ? 1 : 0,
            source_updated_at: record.sourceUpdatedAt,
            updated_at: new Date().toISOString(),
          }),
        )
        .execute();
      return existing?.is_finished === 0 && record.isFinished;
    });
  }
}
