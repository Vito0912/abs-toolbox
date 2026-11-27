import type Database from 'better-sqlite3';
import type { Kysely, Selectable } from 'kysely';
import type { DB, SmartLists } from './db.generated.js';

export interface DatabaseHandle {
  db: Kysely<DB>;
  sqlite: Database.Database;
  close(): Promise<void>;
}

export interface StoredAbsServer {
  id: string;
  name: string;
  url: string;
  adminSecretId: string;
  adminAbsUserId: string | null;
  reconciliationRequired: boolean;
}

export interface JobSummary {
  id: string;
  kind: string;
  status: string;
  attempt: number;
  maxAttempts: number;
  runAfter: string;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export type SmartListRow = Selectable<SmartLists>;

export interface ManagedAbsUserCredential {
  id: string;
  serverId: string;
  userId: string;
  apiKeyId: string;
  secretId: string;
}

export interface StoredAbsUser {
  serverId: string;
  userId: string;
  username: string;
  userType: string;
  selected: boolean;
}

export interface UserMediaProgress {
  itemId: string;
  episodeId: string | null;
  progress: number;
  currentTime: number | null;
  duration: number | null;
  isFinished: boolean;
  sourceUpdatedAt: string | null;
}

export interface AppPrincipal {
  id: string;
  displayName: string;
  email: string | null;
}

export interface OidcLoginState {
  codeVerifier: string;
  nonce: string;
}

export interface StoredAbsEvent {
  id: string;
  serverId: string;
  connectionKind: string;
  userId: string | null;
  eventName: string;
  audience: string | null;
  validation: string;
  payload: unknown;
  domainEvent: unknown;
  receivedAt: string;
}

export interface NewRssFeed {
  cache_days: number;
  name: string;
  source_secret_id: string;
  token_secret_id: string;
  token_hash: string;
  profile_id: string;
}

export interface StoredToolScanRequest {
  server_id: string;
  reasons: number;
  version: number;
  reasonVersions: Record<string, number>;
}

export interface RssFeedUpdate {
  name: string;
  profile_id: string;
  source_secret_id: string;
  cache_days: number;
}
