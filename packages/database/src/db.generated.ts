import type { ColumnType } from "kysely";

export type Generated<T> = T extends ColumnType<infer S, infer I, infer U>
  ? ColumnType<S, I | undefined, U>
  : ColumnType<T, T | undefined, T>;

export interface AbsEventLog {
  abs_user_id: string | null;
  audience: string | null;
  connection_kind: string;
  domain_event_json: string | null;
  event_name: string;
  id: string | null;
  payload_json: string;
  received_at: string;
  server_id: string;
  validation: string;
}

export interface AbsServers {
  admin_abs_user_id: string | null;
  admin_secret_id: string;
  capture_mode: Generated<string>;
  created_at: string;
  id: string | null;
  name: string;
  reconciliation_required: Generated<number>;
  updated_at: string;
  url: string;
}

export interface AbsUserCredentials {
  abs_api_key_id: string;
  abs_user_id: string;
  created_at: string;
  id: string | null;
  last_validated_at: string | null;
  managed_by_toolbox: number;
  secret_id: string;
  server_id: string;
}

export interface AbsUserMediaState {
  current_time: number | null;
  duration: number | null;
  episode_id: Generated<string>;
  is_finished: number;
  library_item_id: string;
  progress: number;
  server_id: string;
  source_updated_at: string | null;
  updated_at: string;
  user_id: string;
}

export interface AbsUsers {
  abs_user_id: string;
  capture_selected: Generated<number>;
  server_id: string;
  user_type: string;
  username: string;
}

export interface AppSettings {
  key: string | null;
  updated_at: string;
  value_json: string;
}

export interface AppUsers {
  created_at: string;
  display_name: string;
  email: string | null;
  id: string | null;
  issuer: string;
  subject: string;
}

export interface AuditLog {
  action: string;
  actor_id: string | null;
  created_at: string;
  details_json: string;
  id: string | null;
  subject_id: string | null;
  subject_type: string;
}

export interface AuthSessions {
  app_user_id: string;
  created_at: string;
  expires_at: string;
  token_hash: string | null;
}

export interface AutomationActions {
  channel_id: string;
  config_json: string;
  id: string | null;
  position: number;
  rule_id: string;
  template_id: string;
}

export interface AutomationRules {
  condition_json: string;
  created_at: string;
  enabled: number;
  event_type: string;
  id: string | null;
  name: string;
  server_id: string;
  updated_at: string;
}

export interface ConversionInputProfiles {
  condition_json: string;
  created_at: string;
  id: string | null;
  name: string;
  updated_at: string;
}

export interface ConversionPolicies {
  created_at: string;
  dry_run: number;
  enabled: number;
  id: string | null;
  library_id: string | null;
  max_parallel: number;
  name: string;
  server_id: string | null;
  start_delay_seconds: number;
  updated_at: string;
}

export interface ConversionProfiles {
  bitrate: number;
  channels: number;
  codec: string;
  created_at: string;
  embed_metadata: number;
  id: string | null;
  name: string;
  rss_encoding_json: string | null;
  updated_at: string;
}

export interface ConversionRules {
  condition_json: string;
  enabled: number;
  id: string | null;
  input_profile_id: string | null;
  policy_id: string;
  position: number;
  profile_id: string;
}

export interface ConversionRuns {
  abs_task_id: string | null;
  error: string | null;
  finished_at: string | null;
  id: string | null;
  item_title: string | null;
  library_item_id: string;
  policy_id: string;
  profile_id: string;
  result_json: string | null;
  server_id: string;
  source_json: string;
  started_at: string | null;
  status: string;
}

export interface Jobs {
  attempt: Generated<number>;
  created_at: string;
  dedupe_key: string | null;
  error: string | null;
  id: string | null;
  kind: string;
  lease_until: string | null;
  max_attempts: Generated<number>;
  payload_json: string;
  run_after: string;
  status: string;
  updated_at: string;
}

export interface LibraryStateChanges {
  revision: number;
  server_id: string;
  title_key: string;
}

export interface LibraryStateItems {
  item_id: string;
  item_json: string;
  library_id: string;
  revision: number;
  server_id: string;
  title_key: string;
}

export interface LibraryStatePendingItems {
  item_id: string;
  revision: number;
  server_id: string;
}

export interface LibraryStateServers {
  invalidated_revision: Generated<number>;
  libraries_json: Generated<string>;
  reconciled_at: string | null;
  revision: Generated<number>;
  server_id: string;
}

export interface LibraryWatchers {
  ambiguous_count: Generated<number>;
  created_at: string;
  deleted_at: string | null;
  enabled: number;
  id: string;
  last_error: string | null;
  last_scan_at: string | null;
  library_id: string;
  library_name: string;
  scan_interval_minutes: Generated<number>;
  scan_mode: Generated<string>;
  server_id: string;
  status: Generated<string>;
  transfer_user_data: number;
}

export interface LibraryWatchMoves {
  created_at: string;
  error: string | null;
  id: string;
  source_id: string;
  source_library_id: string;
  source_library_name: string;
  status: string;
  target_id: string;
  target_library_id: string;
  target_library_name: string;
  target_presence_at: string | null;
  title: string;
  updated_at: string;
  users_json: string;
  watcher_id: string;
}

export interface NotificationChannels {
  config_json: string;
  created_at: string;
  enabled: number;
  id: string | null;
  name: string;
  provider: string;
  secret_id: string | null;
  updated_at: string;
}

export interface NotificationDedupeKeys {
  delivery_id: string;
  expires_at: string | null;
  key: string;
}

export interface NotificationDeliveries {
  attempt: number;
  channel_id: string;
  created_at: string;
  error: string | null;
  event_id: string;
  id: string | null;
  response_code: number | null;
  rule_id: string | null;
  sent_at: string | null;
  status: string;
}

export interface NotificationTemplates {
  body_liquid: string;
  created_at: string;
  event_type: string;
  id: string | null;
  name: string;
  title_liquid: string;
  updated_at: string;
}

export interface OidcLoginStates {
  code_verifier: string;
  created_at: string;
  expires_at: string;
  nonce: string;
  state_hash: string | null;
}

export interface RssProxyFeeds {
  cache_days: Generated<number>;
  id: string;
  name: string;
  profile_id: string;
  source_secret_id: string;
  token_hash: string;
  token_secret_id: string;
}

export interface RssProxySettings {
  enabled: Generated<number>;
  id: Generated<number | null>;
}

export interface Secrets {
  auth_tag: Buffer;
  ciphertext: Buffer;
  created_at: string;
  id: string | null;
  nonce: Buffer;
}

export interface SmartListMemberships {
  first_matched_at: string;
  last_confirmed_at: string;
  library_item_id: string;
  smart_list_id: string;
}

export interface SmartLists {
  abs_target_id: string | null;
  created_at: string;
  description: string | null;
  enabled: number;
  id: string | null;
  last_error: string | null;
  last_reconciled_at: string | null;
  library_id: string;
  name: string;
  order_direction: string;
  order_field: string;
  owner_abs_user_id: string | null;
  rule_tree_json: string;
  scan_interval_minutes: Generated<number>;
  scan_mode: Generated<string>;
  server_id: string;
  status: string;
  target_kind: string;
  updated_at: string;
}

export interface SmartListSyncRuns {
  actual_before_count: number | null;
  added_count: number | null;
  desired_count: number | null;
  error: string | null;
  finished_at: string | null;
  id: string | null;
  removed_count: number | null;
  smart_list_id: string;
  started_at: string;
  status: string;
  trigger: string;
}

export interface ToolScanRequests {
  reasons: number;
  server_id: string;
  version: Generated<number>;
  versions_json: string;
}

export interface ToolScanState {
  kind: string;
  last_scan_at: string;
  request_version: number;
  server_id: string;
  target_id: string;
}

export interface DB {
  abs_event_log: AbsEventLog;
  abs_servers: AbsServers;
  abs_user_credentials: AbsUserCredentials;
  abs_user_media_state: AbsUserMediaState;
  abs_users: AbsUsers;
  app_settings: AppSettings;
  app_users: AppUsers;
  audit_log: AuditLog;
  auth_sessions: AuthSessions;
  automation_actions: AutomationActions;
  automation_rules: AutomationRules;
  conversion_input_profiles: ConversionInputProfiles;
  conversion_policies: ConversionPolicies;
  conversion_profiles: ConversionProfiles;
  conversion_rules: ConversionRules;
  conversion_runs: ConversionRuns;
  jobs: Jobs;
  library_state_changes: LibraryStateChanges;
  library_state_items: LibraryStateItems;
  library_state_pending_items: LibraryStatePendingItems;
  library_state_servers: LibraryStateServers;
  library_watch_moves: LibraryWatchMoves;
  library_watchers: LibraryWatchers;
  notification_channels: NotificationChannels;
  notification_dedupe_keys: NotificationDedupeKeys;
  notification_deliveries: NotificationDeliveries;
  notification_templates: NotificationTemplates;
  oidc_login_states: OidcLoginStates;
  rss_proxy_feeds: RssProxyFeeds;
  rss_proxy_settings: RssProxySettings;
  secrets: Secrets;
  smart_list_memberships: SmartListMemberships;
  smart_list_sync_runs: SmartListSyncRuns;
  smart_lists: SmartLists;
  tool_scan_requests: ToolScanRequests;
  tool_scan_state: ToolScanState;
}
