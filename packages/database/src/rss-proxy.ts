import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { DB } from './db.generated.js';
import type { NewRssFeed, RssFeedUpdate } from './types.js';

export class SqliteRssProxyRepository {
  constructor(private readonly db: Kysely<DB>) {}

  async enabled() {
    const row = await this.db
      .selectFrom('rss_proxy_settings')
      .select('enabled')
      .where('id', '=', 1)
      .executeTakeFirstOrThrow();
    return row.enabled === 1;
  }

  async setEnabled(enabled: boolean) {
    await this.db
      .updateTable('rss_proxy_settings')
      .set({ enabled: Number(enabled) })
      .where('id', '=', 1)
      .execute();
  }

  feeds() {
    return this.db.selectFrom('rss_proxy_feeds').selectAll().orderBy('name').execute();
  }

  get(id: string) {
    return this.db
      .selectFrom('rss_proxy_feeds')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
  }

  update(id: string, input: RssFeedUpdate) {
    return this.db.transaction().execute(async (transaction) => {
      const existing = await transaction
        .selectFrom('rss_proxy_feeds')
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirst();
      if (!existing) {
        return null;
      }
      const updated = await transaction
        .updateTable('rss_proxy_feeds')
        .set(input)
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      if (existing.source_secret_id !== input.source_secret_id) {
        await transaction
          .deleteFrom('secrets')
          .where('id', '=', existing.source_secret_id)
          .execute();
      }
      return updated;
    });
  }

  find(tokenHash: string) {
    return this.db
      .selectFrom('rss_proxy_feeds')
      .selectAll()
      .where('token_hash', '=', tokenHash)
      .executeTakeFirst();
  }

  async create(input: NewRssFeed) {
    const feed = { id: randomUUID(), ...input };
    await this.db.insertInto('rss_proxy_feeds').values(feed).execute();
    return feed;
  }

  async delete(id: string) {
    return this.db.transaction().execute(async (transaction) => {
      const feed = await transaction
        .selectFrom('rss_proxy_feeds')
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirst();
      if (!feed) {
        return false;
      }
      await transaction.deleteFrom('rss_proxy_feeds').where('id', '=', id).execute();
      await transaction
        .deleteFrom('secrets')
        .where('id', 'in', [feed.source_secret_id, feed.token_secret_id])
        .execute();
      return true;
    });
  }
}
