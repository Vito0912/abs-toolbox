import type { Kysely, Transaction } from 'kysely';
import { z } from 'zod';
import type { DB } from './db.generated.js';
import { libraryStateItemSchema, libraryTitleKey } from './library-state-schemas.js';
import type { LibraryStateItem, LibraryStateLibrary } from './library-state-types.js';

const librariesSchema = z.array(z.object({ id: z.string(), name: z.string() }));
function decode(value: string): LibraryStateItem {
  return libraryStateItemSchema.parse(JSON.parse(value) as unknown);
}
export class SqliteLibraryStateRepository {
  constructor(private readonly db: Kysely<DB>) {}

  async state(serverId: string) {
    const row = await this.db
      .selectFrom('library_state_servers')
      .selectAll()
      .where('server_id', '=', serverId)
      .executeTakeFirst();
    return {
      revision: row?.revision ?? 0,
      reconciledAt: row?.reconciled_at ?? null,
      libraries: librariesSchema.parse(JSON.parse(row?.libraries_json ?? '[]') as unknown),
    };
  }
  async setLibraries(serverId: string, libraries: LibraryStateLibrary[]) {
    const value = JSON.stringify(librariesSchema.parse(libraries));
    await this.db
      .insertInto('library_state_servers')
      .values({ server_id: serverId, libraries_json: value })
      .onConflict((conflict) => conflict.column('server_id').doUpdateSet({ libraries_json: value }))
      .execute();
  }
  async get(serverId: string, itemId: string) {
    const row = await this.db
      .selectFrom('library_state_items')
      .select('item_json')
      .where('server_id', '=', serverId)
      .where('item_id', '=', itemId)
      .executeTakeFirst();
    return row ? decode(row.item_json) : null;
  }
  async items(serverId: string, titleKey?: string) {
    let query = this.db
      .selectFrom('library_state_items')
      .select('item_json')
      .where('server_id', '=', serverId);
    if (titleKey !== undefined) {
      query = query.where('title_key', '=', titleKey);
    }
    return (await query.execute()).map((row) => decode(row.item_json));
  }
  private async nextRevision(transaction: Transaction<DB>, serverId: string) {
    await transaction
      .insertInto('library_state_servers')
      .values({ server_id: serverId })
      .onConflict((conflict) => conflict.column('server_id').doNothing())
      .execute();
    const row = await transaction
      .updateTable('library_state_servers')
      .set((builder) => ({ revision: builder('revision', '+', 1) }))
      .where('server_id', '=', serverId)
      .returning('revision')
      .executeTakeFirstOrThrow();
    return row.revision;
  }
  private async changed(
    transaction: Transaction<DB>,
    serverId: string,
    titleKey: string,
    revision: number,
  ) {
    await transaction
      .insertInto('library_state_changes')
      .values({ server_id: serverId, title_key: titleKey, revision })
      .onConflict((conflict) =>
        conflict.columns(['server_id', 'title_key']).doUpdateSet({ revision }),
      )
      .execute();
  }
  private async write(
    transaction: Transaction<DB>,
    serverId: string,
    item: LibraryStateItem,
    revision: number,
  ) {
    const previous = await transaction
      .selectFrom('library_state_items')
      .select(['title_key', 'item_json'])
      .where('server_id', '=', serverId)
      .where('item_id', '=', item.id)
      .executeTakeFirst();
    if (previous?.item_json === JSON.stringify(libraryStateItemSchema.parse(item))) {
      return;
    }
    for (const title of new Set([
      libraryTitleKey(item.title),
      ...(previous ? [previous.title_key] : []),
    ])) {
      await transaction
        .insertInto('library_state_changes')
        .values({ server_id: serverId, title_key: title, revision })
        .onConflict((conflict) =>
          conflict.columns(['server_id', 'title_key']).doUpdateSet({ revision }),
        )
        .execute();
    }
    const row = {
      server_id: serverId,
      item_id: item.id,
      library_id: item.libraryId,
      title_key: libraryTitleKey(item.title),
      item_json: JSON.stringify(libraryStateItemSchema.parse(item)),
      revision,
    };
    await transaction
      .insertInto('library_state_items')
      .values(row)
      .onConflict((conflict) => conflict.columns(['server_id', 'item_id']).doUpdateSet(row))
      .execute();
  }
  async save(
    serverId: string,
    input: LibraryStateItem,
    expectedRevision?: number,
  ): Promise<boolean> {
    const item = libraryStateItemSchema.parse(input);
    return this.db.transaction().execute(async (transaction) => {
      const generation = await transaction
        .selectFrom('library_state_servers')
        .select('invalidated_revision')
        .where('server_id', '=', serverId)
        .executeTakeFirst();
      if (
        expectedRevision !== undefined &&
        expectedRevision < (generation?.invalidated_revision ?? 0)
      ) {
        return false;
      }
      const old = await transaction
        .selectFrom('library_state_items')
        .select(['revision', 'item_json'])
        .where('server_id', '=', serverId)
        .where('item_id', '=', item.id)
        .executeTakeFirst();
      const pending = await transaction
        .selectFrom('library_state_pending_items')
        .select('revision')
        .where('server_id', '=', serverId)
        .where('item_id', '=', item.id)
        .executeTakeFirst();
      if (
        expectedRevision !== undefined &&
        Math.max(old?.revision ?? 0, pending?.revision ?? 0) > expectedRevision
      ) {
        return false;
      }
      await transaction
        .deleteFrom('library_state_pending_items')
        .where('server_id', '=', serverId)
        .where('item_id', '=', item.id)
        .execute();
      if (old?.item_json === JSON.stringify(item) && !pending) {
        return false;
      }
      const revision = await this.nextRevision(transaction, serverId);
      if (pending) {
        await this.changed(transaction, serverId, '', revision);
      }
      await this.write(transaction, serverId, item, revision);
      return true;
    });
  }
  async reconcile(
    serverId: string,
    items: LibraryStateItem[],
    libraries: LibraryStateLibrary[],
    startedRevision: number,
  ) {
    await this.db.transaction().execute(async (transaction) => {
      const generation = await transaction
        .selectFrom('library_state_servers')
        .select('invalidated_revision')
        .where('server_id', '=', serverId)
        .executeTakeFirst();
      if (startedRevision < (generation?.invalidated_revision ?? 0)) {
        return;
      }
      const old = await transaction
        .selectFrom('library_state_items')
        .selectAll()
        .where('server_id', '=', serverId)
        .execute();
      const byId = new Map(old.map((row) => [row.item_id, row]));
      const seen = new Set(items.map((item) => item.id));
      const revision = await this.nextRevision(transaction, serverId);
      const cleared = await transaction
        .deleteFrom('library_state_pending_items')
        .where('server_id', '=', serverId)
        .where('revision', '<=', startedRevision)
        .executeTakeFirst();
      if (cleared.numDeletedRows > 0n) {
        await this.changed(transaction, serverId, '', revision);
      }
      for (const item of items) {
        if ((byId.get(item.id)?.revision ?? 0) <= startedRevision) {
          await this.write(transaction, serverId, item, revision);
        }
      }
      for (const row of old) {
        if (!seen.has(row.item_id) && row.revision <= startedRevision) {
          const item = decode(row.item_json);
          await this.write(
            transaction,
            serverId,
            {
              ...item,
              missing: true,
              removed: true,
              book: item.book ? { ...item.book, isMissing: true } : null,
            },
            revision,
          );
        }
      }
      await transaction
        .updateTable('library_state_servers')
        .set({
          reconciled_at: new Date().toISOString(),
          libraries_json: JSON.stringify(librariesSchema.parse(libraries)),
        })
        .where('server_id', '=', serverId)
        .execute();
    });
  }
  async unresolved(serverId: string) {
    return this.db
      .selectFrom('library_state_pending_items')
      .select('item_id')
      .where('server_id', '=', serverId)
      .execute();
  }
  async markUnresolved(serverId: string, itemId: string) {
    await this.db.transaction().execute(async (transaction) => {
      const revision = await this.nextRevision(transaction, serverId);
      await this.changed(transaction, serverId, '', revision);
      await transaction
        .insertInto('library_state_pending_items')
        .values({ server_id: serverId, item_id: itemId, revision })
        .onConflict((conflict) =>
          conflict.columns(['server_id', 'item_id']).doUpdateSet({ revision }),
        )
        .execute();
    });
  }
  async clearUnresolved(serverId: string, itemId: string, expectedRevision?: number) {
    await this.db.transaction().execute(async (transaction) => {
      let query = transaction
        .deleteFrom('library_state_pending_items')
        .where('server_id', '=', serverId)
        .where('item_id', '=', itemId);
      if (expectedRevision !== undefined) {
        query = query.where('revision', '<=', expectedRevision);
      }
      const cleared = await query.executeTakeFirst();
      if (cleared.numDeletedRows > 0n) {
        await this.changed(
          transaction,
          serverId,
          '',
          await this.nextRevision(transaction, serverId),
        );
      }
    });
  }
  async changes(serverId?: string) {
    let query = this.db.selectFrom('library_state_changes').selectAll();
    if (serverId) {
      query = query.where('server_id', '=', serverId);
    }
    return query.execute();
  }
  async acknowledge(serverId: string, titleKey: string, revision: number) {
    await this.db
      .deleteFrom('library_state_changes')
      .where('server_id', '=', serverId)
      .where('title_key', '=', titleKey)
      .where('revision', '<=', revision)
      .execute();
  }
  async clear(serverId: string) {
    await this.db.transaction().execute(async (transaction) => {
      await transaction
        .deleteFrom('library_state_pending_items')
        .where('server_id', '=', serverId)
        .execute();
      await transaction
        .deleteFrom('library_state_changes')
        .where('server_id', '=', serverId)
        .execute();
      await transaction
        .deleteFrom('library_state_items')
        .where('server_id', '=', serverId)
        .execute();
      const revision = await this.nextRevision(transaction, serverId);
      await transaction
        .updateTable('library_state_servers')
        .set({ invalidated_revision: revision, libraries_json: '[]', reconciled_at: null })
        .where('server_id', '=', serverId)
        .execute();
    });
  }
}
