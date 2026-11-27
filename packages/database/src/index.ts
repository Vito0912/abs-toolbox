import { chmodSync, existsSync } from 'node:fs';
import Database from 'better-sqlite3';
import { Kysely, SqliteDialect } from 'kysely';
import { Migrator, type MigrationProvider } from 'kysely/migration';
import { migrations } from './migrations.js';
import type { DB } from './db.generated.js';
import type { DatabaseHandle } from './types.js';
export { EncryptedSecretRepository, parseMasterKey } from './secrets.js';
export { upsertConfiguration } from './configuration.js';
export type { DB } from './db.generated.js';
export { SqliteServerRepository, SqliteJobRepository } from './repositories.js';
export { SqliteSmartListRepository } from './smart-lists.js';
export { SqliteConversionRepository } from './converter.js';
export { SqliteAbsUserRepository } from './abs-users.js';
export { SqliteUserProgressRepository } from './user-progress.js';
export { SqliteNotificationRepository } from './notifications.js';
export { SqliteAuthRepository, hashOpaqueToken, newOpaqueToken } from './auth.js';
export { SqliteAbsEventRepository } from './events.js';
export type {
  DatabaseHandle,
  StoredAbsServer,
  JobSummary,
  StoredAbsUser,
  ManagedAbsUserCredential,
  UserMediaProgress,
  AppPrincipal,
  OidcLoginState,
  StoredAbsEvent,
} from './types.js';

const migrationProvider: MigrationProvider = { getMigrations: async () => migrations };

export async function openDatabase(filename: string): Promise<DatabaseHandle> {
  const sqlite = new Database(filename);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  if (filename !== ':memory:') {
    for (const path of [filename, `${filename}-wal`, `${filename}-shm`]) {
      if (existsSync(path)) chmodSync(path, 0o600);
    }
  }
  const db = new Kysely<DB>({ dialect: new SqliteDialect({ database: sqlite }) });
  try {
    const result = await new Migrator({ db, provider: migrationProvider }).migrateToLatest();
    if (result.error) {
      throw result.error;
    }
  } catch (error) {
    await db.destroy();
    throw error;
  }
  return { db, sqlite, close: () => db.destroy() };
}
export { SqliteLibraryWatchRepository } from './library-watch.js';
export { SqliteRssProxyRepository } from './rss-proxy.js';
export { SqliteToolScanRepository } from './tool-scans.js';

export { SqliteAbsMetricsRepository } from './abs-metrics.js';

export { SqliteLibraryStateRepository } from './library-state.js';
export {
  libraryStateItemSchema,
  storedWatchBookSchema,
  libraryTitleKey,
} from './library-state-schemas.js';
export type { LibraryStateItem, LibraryStateLibrary } from './library-state-types.js';
