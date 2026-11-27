import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { DB } from './db.generated.js';
import type { ManagedAbsUserCredential, StoredAbsUser } from './types.js';

export class SqliteAbsUserRepository {
  constructor(private readonly db: Kysely<DB>) {}

  async syncUsers(
    serverId: string,
    users: readonly { id: string; username: string; type: string }[],
  ): Promise<void> {
    const seen = new Set(users.map((user) => user.id));

    for (const user of users) {
      await this.db
        .insertInto('abs_users')
        .values({
          server_id: serverId,
          abs_user_id: user.id,
          username: user.username,
          user_type: user.type,
          capture_selected: 0,
        })
        .onConflict((oc) =>
          oc
            .columns(['server_id', 'abs_user_id'])
            .doUpdateSet({ username: user.username, user_type: user.type }),
        )
        .execute();
    }

    const stored = await this.users(serverId);
    const removed = stored.filter((user) => !seen.has(user.userId)).map((user) => user.userId);
    if (removed.length) {
      await this.db
        .deleteFrom('abs_users')
        .where('server_id', '=', serverId)
        .where('abs_user_id', 'in', removed)
        .execute();
    }
  }

  async users(serverId: string): Promise<StoredAbsUser[]> {
    const rows = await this.db
      .selectFrom('abs_users')
      .selectAll()
      .where('server_id', '=', serverId)
      .orderBy('username')
      .execute();
    return rows.map((row) => ({
      serverId: row.server_id,
      userId: row.abs_user_id,
      username: row.username,
      userType: row.user_type,
      selected: row.capture_selected === 1,
    }));
  }

  async captureMode(serverId: string): Promise<'disabled' | 'all' | 'selected'> {
    const row = await this.db
      .selectFrom('abs_servers')
      .select('capture_mode')
      .where('id', '=', serverId)
      .executeTakeFirst();
    if (!row) {
      throw new Error('ABS server not found');
    }
    if (row.capture_mode !== 'all' && row.capture_mode !== 'selected') {
      return 'disabled';
    }
    return row.capture_mode;
  }

  async setCapture(
    serverId: string,
    mode: 'disabled' | 'all' | 'selected',
    selectedUserIds: readonly string[],
  ): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      await trx
        .updateTable('abs_servers')
        .set({ capture_mode: mode, updated_at: new Date().toISOString() })
        .where('id', '=', serverId)
        .execute();
      await trx
        .updateTable('abs_users')
        .set({ capture_selected: 0 })
        .where('server_id', '=', serverId)
        .execute();
      if (selectedUserIds.length) {
        await trx
          .updateTable('abs_users')
          .set({ capture_selected: 1 })
          .where('server_id', '=', serverId)
          .where('abs_user_id', 'in', [...selectedUserIds])
          .execute();
      }
    });
  }

  async credentials(serverId: string): Promise<ManagedAbsUserCredential[]> {
    const rows = await this.db
      .selectFrom('abs_user_credentials')
      .selectAll()
      .where('server_id', '=', serverId)
      .execute();
    return rows.map((row) => ({
      id: row.id ?? '',
      serverId: row.server_id,
      userId: row.abs_user_id,
      apiKeyId: row.abs_api_key_id,
      secretId: row.secret_id,
    }));
  }

  async saveCredential(
    serverId: string,
    userId: string,
    apiKeyId: string,
    secretId: string,
  ): Promise<ManagedAbsUserCredential> {
    const credential = { id: randomUUID(), serverId, userId, apiKeyId, secretId };
    await this.db
      .insertInto('abs_user_credentials')
      .values({
        id: credential.id,
        server_id: serverId,
        abs_user_id: userId,
        abs_api_key_id: apiKeyId,
        secret_id: secretId,
        managed_by_toolbox: 1,
        created_at: new Date().toISOString(),
        last_validated_at: null,
      })
      .execute();
    return credential;
  }

  async deleteCredential(id: string): Promise<void> {
    await this.db.deleteFrom('abs_user_credentials').where('id', '=', id).execute();
  }
}
