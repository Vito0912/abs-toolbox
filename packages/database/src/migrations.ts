import type { Migration } from 'kysely/migration';
import { sql } from 'kysely';

const initialSchema = [
  `CREATE TABLE app_users (
    id TEXT PRIMARY KEY,
    issuer TEXT NOT NULL,
    subject TEXT NOT NULL,
    display_name TEXT NOT NULL,
    email TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (issuer, subject)
  )`,
  `CREATE TABLE auth_sessions (
    token_hash TEXT PRIMARY KEY,
    app_user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE secrets (
    id TEXT PRIMARY KEY,
    nonce BLOB NOT NULL,
    ciphertext BLOB NOT NULL,
    auth_tag BLOB NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE abs_servers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    admin_secret_id TEXT NOT NULL REFERENCES secrets(id),
    admin_abs_user_id TEXT,
    capture_mode TEXT NOT NULL DEFAULT 'disabled' CHECK (capture_mode IN ('disabled','all','selected')),
    reconciliation_required INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE abs_users (
    server_id TEXT NOT NULL REFERENCES abs_servers(id) ON DELETE CASCADE,
    abs_user_id TEXT NOT NULL,
    username TEXT NOT NULL,
    user_type TEXT NOT NULL,
    capture_selected INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (server_id, abs_user_id)
  )`,
  `CREATE TABLE abs_user_credentials (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL REFERENCES abs_servers(id) ON DELETE CASCADE,
    abs_user_id TEXT NOT NULL,
    abs_api_key_id TEXT NOT NULL,
    secret_id TEXT NOT NULL REFERENCES secrets(id),
    managed_by_toolbox INTEGER NOT NULL CHECK (managed_by_toolbox = 1),
    created_at TEXT NOT NULL,
    last_validated_at TEXT,
    UNIQUE (server_id, abs_user_id)
  )`,
  `CREATE TABLE jobs (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('queued','running','succeeded','failed','cancelled','skipped')),
    payload_json TEXT NOT NULL,
    dedupe_key TEXT,
    attempt INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 3,
    run_after TEXT NOT NULL,
    lease_until TEXT,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE abs_event_log (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL REFERENCES abs_servers(id) ON DELETE CASCADE,
    connection_kind TEXT NOT NULL,
    abs_user_id TEXT,
    event_name TEXT NOT NULL,
    audience TEXT,
    validation TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    received_at TEXT NOT NULL,
    domain_event_json TEXT
  )`,
  `CREATE TABLE abs_user_media_state (
    server_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    library_item_id TEXT NOT NULL,
    episode_id TEXT NOT NULL DEFAULT '',
    progress REAL NOT NULL,
    current_time REAL,
    duration REAL,
    is_finished INTEGER NOT NULL,
    source_updated_at TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (server_id, user_id, library_item_id, episode_id)
  )`,
  `CREATE TABLE conversion_profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    codec TEXT NOT NULL,
    bitrate INTEGER NOT NULL,
    channels INTEGER NOT NULL,
    embed_metadata INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    rss_encoding_json TEXT
  )`,
  `CREATE TABLE conversion_policies (
    id TEXT PRIMARY KEY,
    server_id TEXT REFERENCES abs_servers(id),
    library_id TEXT,
    name TEXT NOT NULL,
    enabled INTEGER NOT NULL,
    max_parallel INTEGER NOT NULL,
    start_delay_seconds INTEGER NOT NULL,
    dry_run INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE conversion_rules (
    id TEXT PRIMARY KEY,
    policy_id TEXT NOT NULL REFERENCES conversion_policies(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    condition_json TEXT NOT NULL,
    profile_id TEXT NOT NULL REFERENCES conversion_profiles(id),
    enabled INTEGER NOT NULL,
    input_profile_id TEXT REFERENCES conversion_input_profiles(id),
    UNIQUE (policy_id, position)
  )`,
  `CREATE TABLE conversion_runs (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL REFERENCES abs_servers(id),
    library_item_id TEXT NOT NULL,
    policy_id TEXT NOT NULL REFERENCES conversion_policies(id),
    profile_id TEXT NOT NULL REFERENCES conversion_profiles(id),
    status TEXT NOT NULL,
    abs_task_id TEXT,
    source_json TEXT NOT NULL,
    result_json TEXT,
    started_at TEXT,
    finished_at TEXT,
    error TEXT,
    item_title TEXT
  )`,
  `CREATE TABLE notification_channels (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    provider TEXT NOT NULL,
    config_json TEXT NOT NULL,
    secret_id TEXT REFERENCES secrets(id),
    enabled INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE notification_templates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    title_liquid TEXT NOT NULL,
    body_liquid TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    event_type TEXT NOT NULL
  )`,
  `CREATE TABLE automation_rules (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    event_type TEXT NOT NULL,
    condition_json TEXT NOT NULL,
    enabled INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    server_id TEXT NOT NULL REFERENCES abs_servers(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE automation_actions (
    id TEXT PRIMARY KEY,
    rule_id TEXT NOT NULL REFERENCES automation_rules(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    channel_id TEXT NOT NULL REFERENCES notification_channels(id),
    template_id TEXT NOT NULL REFERENCES notification_templates(id),
    config_json TEXT NOT NULL,
    UNIQUE (rule_id, position)
  )`,
  `CREATE TABLE notification_deliveries (
    id TEXT PRIMARY KEY,
    rule_id TEXT REFERENCES automation_rules(id),
    channel_id TEXT NOT NULL REFERENCES notification_channels(id),
    event_id TEXT NOT NULL,
    status TEXT NOT NULL,
    attempt INTEGER NOT NULL,
    response_code INTEGER,
    error TEXT,
    created_at TEXT NOT NULL,
    sent_at TEXT
  )`,
  `CREATE TABLE smart_lists (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL REFERENCES abs_servers(id) ON DELETE CASCADE,
    library_id TEXT NOT NULL,
    target_kind TEXT NOT NULL CHECK (target_kind IN ('collection','playlist')),
    owner_abs_user_id TEXT,
    name TEXT NOT NULL,
    description TEXT,
    enabled INTEGER NOT NULL,
    rule_tree_json TEXT NOT NULL,
    order_field TEXT NOT NULL,
    order_direction TEXT NOT NULL,
    abs_target_id TEXT,
    status TEXT NOT NULL,
    last_reconciled_at TEXT,
    last_error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    scan_mode TEXT NOT NULL DEFAULT 'manual',
    scan_interval_minutes INTEGER NOT NULL DEFAULT 60,
    CHECK ((target_kind = 'collection' AND owner_abs_user_id IS NULL) OR (target_kind = 'playlist' AND owner_abs_user_id IS NOT NULL))
  )`,
  `CREATE TABLE smart_list_memberships (
    smart_list_id TEXT NOT NULL REFERENCES smart_lists(id) ON DELETE CASCADE,
    library_item_id TEXT NOT NULL,
    first_matched_at TEXT NOT NULL,
    last_confirmed_at TEXT NOT NULL,
    PRIMARY KEY (smart_list_id, library_item_id)
  )`,
  `CREATE TABLE smart_list_sync_runs (
    id TEXT PRIMARY KEY,
    smart_list_id TEXT NOT NULL REFERENCES smart_lists(id) ON DELETE CASCADE,
    trigger TEXT NOT NULL,
    status TEXT NOT NULL,
    desired_count INTEGER,
    actual_before_count INTEGER,
    added_count INTEGER,
    removed_count INTEGER,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    error TEXT
  )`,
  `CREATE TABLE app_settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE audit_log (
    id TEXT PRIMARY KEY,
    actor_id TEXT,
    action TEXT NOT NULL,
    subject_type TEXT NOT NULL,
    subject_id TEXT,
    details_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX jobs_active_dedupe_key ON jobs(dedupe_key) WHERE dedupe_key IS NOT NULL AND status IN ('queued','running')`,
  `CREATE TABLE conversion_input_profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    condition_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE oidc_login_states (
    state_hash TEXT PRIMARY KEY,
    code_verifier TEXT NOT NULL,
    nonce TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX abs_event_log_received_at ON abs_event_log(received_at DESC)`,
  `CREATE TABLE library_watchers (
    id TEXT PRIMARY KEY NOT NULL,
    server_id TEXT NOT NULL REFERENCES abs_servers(id) ON DELETE CASCADE,
    library_id TEXT NOT NULL,
    library_name TEXT NOT NULL,
    enabled INTEGER NOT NULL,
    transfer_user_data INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    last_scan_at TEXT,
    last_error TEXT,
    status TEXT NOT NULL DEFAULT 'idle',
    ambiguous_count INTEGER NOT NULL DEFAULT 0,
    deleted_at TEXT,
    scan_interval_minutes INTEGER NOT NULL DEFAULT 60,
    scan_mode TEXT NOT NULL DEFAULT 'manual',
    UNIQUE(server_id, library_id)
  )`,
  `CREATE TABLE rss_proxy_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE rss_proxy_feeds (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    source_secret_id TEXT NOT NULL REFERENCES secrets(id),
    token_secret_id TEXT NOT NULL REFERENCES secrets(id),
    token_hash TEXT NOT NULL UNIQUE,
    profile_id TEXT NOT NULL REFERENCES conversion_profiles(id) ON DELETE RESTRICT,
    cache_days INTEGER NOT NULL DEFAULT 0 CHECK (cache_days >= 0 AND cache_days <= 365)
  )`,
  `CREATE TABLE tool_scan_requests (
    server_id TEXT PRIMARY KEY NOT NULL REFERENCES abs_servers(id) ON DELETE CASCADE,
    reasons INTEGER NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    versions_json TEXT NOT NULL
  )`,
  `CREATE TABLE tool_scan_state (
    server_id TEXT NOT NULL REFERENCES abs_servers(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    target_id TEXT NOT NULL,
    last_scan_at TEXT NOT NULL,
    request_version INTEGER NOT NULL,
    PRIMARY KEY(server_id, kind, target_id)
  )`,
  `CREATE TABLE library_state_servers (
    server_id TEXT PRIMARY KEY NOT NULL REFERENCES abs_servers(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL DEFAULT 0,
    invalidated_revision INTEGER NOT NULL DEFAULT 0,
    reconciled_at TEXT,
    libraries_json TEXT NOT NULL DEFAULT '[]'
  )`,
  `CREATE TABLE library_state_items (
    server_id TEXT NOT NULL REFERENCES abs_servers(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL,
    library_id TEXT NOT NULL,
    title_key TEXT NOT NULL,
    item_json TEXT NOT NULL,
    revision INTEGER NOT NULL,
    PRIMARY KEY (server_id, item_id)
  )`,
  `CREATE TABLE library_state_pending_items (
    server_id TEXT NOT NULL REFERENCES abs_servers(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    PRIMARY KEY (server_id, item_id)
  )`,
  `CREATE TABLE library_state_changes (
    server_id TEXT NOT NULL REFERENCES abs_servers(id) ON DELETE CASCADE,
    title_key TEXT NOT NULL,
    revision INTEGER NOT NULL,
    PRIMARY KEY (server_id, title_key)
  )`,
  `CREATE INDEX library_state_title ON library_state_items(server_id, title_key)`,
  `CREATE TABLE library_watch_moves (
    id TEXT PRIMARY KEY NOT NULL,
    watcher_id TEXT NOT NULL REFERENCES library_watchers(id) ON DELETE CASCADE,
    source_id TEXT NOT NULL,
    target_id TEXT NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL,
    users_json TEXT NOT NULL,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    source_library_id TEXT NOT NULL,
    target_library_id TEXT NOT NULL,
    source_library_name TEXT NOT NULL,
    target_library_name TEXT NOT NULL,
    target_presence_at TEXT
  )`,
  `CREATE INDEX library_watch_move_source ON library_watch_moves(watcher_id,source_id)`,
  `CREATE INDEX library_watch_move_target ON library_watch_moves(watcher_id,target_id)`,
  `INSERT INTO rss_proxy_settings (id, enabled) VALUES (1, 0)`,
] as const;

export const migrations: Record<string, Migration> = {
  '0001_initial_schema': {
    up: async (db) => {
      for (const statement of initialSchema) {
        await sql.raw(statement).execute(db);
      }
    },
    down: async () => {
      throw new Error('Database downgrades are not supported');
    },
  },
  '0002_notification_deduplication': {
    up: async (db) => {
      await sql`CREATE TABLE notification_dedupe_keys (
        key TEXT PRIMARY KEY NOT NULL,
        delivery_id TEXT NOT NULL REFERENCES notification_deliveries(id) ON DELETE CASCADE,
        expires_at TEXT
      )`.execute(db);
    },
    down: async () => {
      throw new Error('Database downgrades are not supported');
    },
  },
};
