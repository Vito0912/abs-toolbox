import { createHash } from 'node:crypto';
import {
  EncryptedSecretRepository,
  parseMasterKey,
  upsertConfiguration,
  hashOpaqueToken,
  newOpaqueToken,
  type DatabaseHandle,
  type DB,
} from '@abs-toolbox/database';
import {
  validateNotificationCondition,
  validateNotificationTemplate,
} from '@abs-toolbox/automation/notifications';
import { resourceKinds, type DeclarativeConfig, type ResourceKind } from './declarative-schema.js';

export const resourceTables: Record<ResourceKind, keyof DB> = {
  servers: 'abs_servers',
  conversionInputProfiles: 'conversion_input_profiles',
  conversionProfiles: 'conversion_profiles',
  conversionPolicies: 'conversion_policies',
  conversionRules: 'conversion_rules',
  smartLists: 'smart_lists',
  notificationChannels: 'notification_channels',
  notificationTemplates: 'notification_templates',
  notificationRules: 'automation_rules',
  notificationActions: 'automation_actions',
  libraryWatches: 'library_watchers',
  rssFeeds: 'rss_proxy_feeds',
};
export type ManagedEntry = { kind: string; id: string };
export function managedEntries(config: DeclarativeConfig | null): ManagedEntry[] {
  if (!config) return [];
  return [
    ...config.notificationActions.map((action) => ({
      kind: 'notificationRules',
      id: action.ruleId,
    })),
    ...[
      ...new Set([
        ...config.conversionRules.map((rule) => rule.policyId),
        ...config.conversionPolicies.map((policy) => policy.id),
      ]),
    ].map((id) => ({ kind: 'conversionRuleSets', id })),
    ...resourceKinds.flatMap((kind) => config[kind].map(({ id }) => ({ kind, id }))),
    ...(['conversionScan', 'rssProxy', 'absMetrics'] as const)
      .filter((kind) => config[kind] !== undefined)
      .map((kind) => ({ kind, id: 'settings' })),
  ];
}

export async function applyDeclarativeConfig(
  database: DatabaseHandle,
  config: DeclarativeConfig,
  masterKey?: string,
): Promise<void> {
  await database.db.transaction().execute(async (db) => {
    const now = new Date().toISOString();
    const timestamps = { created_at: now, updated_at: now };
    const secrets = masterKey ? new EncryptedSecretRepository(db, parseMasterKey(masterKey)) : null;
    async function secret(value: string, previous?: string | null) {
      if (!secrets) throw new Error('YAML credentials require APP_MASTER_KEY');
      if (previous && (await secrets.get(previous)) === value) return previous;
      const id = await secrets.save(value);
      if (previous) oldSecrets.add(previous);
      return id;
    }
    const oldSecrets = new Set<string>();
    const upsert = (
      table: keyof DB,
      values: Record<string, string | number | null>,
      defaults = {},
    ) => upsertConfiguration(db, table, values, defaults);
    async function requireReference(table: keyof DB, id: string | null) {
      if (id === null) return;
      if (!(await db.selectFrom(table).select('id').where('id', '=', id).executeTakeFirst()))
        throw new Error(`Configuration references missing ${table} entry ${id}`);
    }
    for (const item of config.servers) {
      const previous = await db
        .selectFrom('abs_servers')
        .selectAll()
        .where('id', '=', item.id)
        .executeTakeFirst();
      const secretId = await secret(item.adminApiToken, previous?.admin_secret_id);
      const changed =
        previous && (previous.url !== item.url || previous.admin_secret_id !== secretId);
      await upsert(
        'abs_servers',
        {
          id: item.id,
          name: item.name,
          url: item.url,
          admin_secret_id: secretId,
          updated_at: now,
          ...(changed ? { admin_abs_user_id: null, reconciliation_required: 1 } : {}),
          ...(item.capture ? { capture_mode: item.capture.mode } : {}),
        },
        {
          ...timestamps,
          admin_abs_user_id: null,
          reconciliation_required: 1,
          capture_mode: 'disabled',
        },
      );
      if (previous && previous.url !== item.url) {
        await db
          .deleteFrom('library_state_pending_items')
          .where('server_id', '=', item.id)
          .execute();
        await db.deleteFrom('library_state_changes').where('server_id', '=', item.id).execute();
        await db.deleteFrom('library_state_items').where('server_id', '=', item.id).execute();
        await db.deleteFrom('library_state_servers').where('server_id', '=', item.id).execute();
      }
      if (item.capture) {
        await db
          .updateTable('abs_users')
          .set({ capture_selected: 0 })
          .where('server_id', '=', item.id)
          .execute();
        for (const userId of item.capture.selectedUserIds) {
          await db
            .insertInto('abs_users')
            .values({
              server_id: item.id,
              abs_user_id: userId,
              username: userId,
              user_type: 'user',
              capture_selected: 1,
            })
            .onConflict((oc) =>
              oc.columns(['server_id', 'abs_user_id']).doUpdateSet({ capture_selected: 1 }),
            )
            .execute();
        }
      }
    }
    for (const item of config.conversionInputProfiles)
      await upsert(
        'conversion_input_profiles',
        {
          id: item.id,
          name: item.name,
          condition_json: JSON.stringify(item.condition),
          updated_at: now,
        },
        timestamps,
      );
    for (const item of config.conversionProfiles)
      await upsert(
        'conversion_profiles',
        {
          id: item.id,
          name: item.name,
          codec: item.codec,
          bitrate: item.bitrateKbps,
          channels: item.channels,
          embed_metadata: +item.embedMetadata,
          rss_encoding_json: item.rssEncoding ? JSON.stringify(item.rssEncoding) : null,
          updated_at: now,
        },
        timestamps,
      );
    for (const item of config.conversionPolicies) {
      await requireReference('abs_servers', item.serverId);
      await upsert(
        'conversion_policies',
        {
          id: item.id,
          name: item.name,
          server_id: item.serverId,
          library_id: item.libraryId,
          enabled: +item.enabled,
          max_parallel: item.maxParallel,
          start_delay_seconds: item.startDelaySeconds,
          dry_run: +item.dryRun,
          updated_at: now,
        },
        timestamps,
      );
    }
    const unmanagedRules: Array<{ id: string; position: number; policyId: string }> = [];
    const policiesWithRules = new Set(config.conversionRules.map((rule) => rule.policyId));
    for (const policyId of policiesWithRules) {
      const existing = await db
        .selectFrom('conversion_rules')
        .select(['id', 'position'])
        .where('policy_id', '=', policyId)
        .execute();
      let spare = Math.min(0, ...existing.map((rule) => rule.position)) - 1;
      for (const rule of existing) {
        if (rule.id && !config.conversionRules.some((entry) => entry.id === rule.id))
          unmanagedRules.push({ id: rule.id, position: rule.position, policyId });
        await db
          .updateTable('conversion_rules')
          .set({ position: spare-- })
          .where('id', '=', rule.id)
          .execute();
      }
    }
    for (const item of config.conversionRules) {
      await requireReference('conversion_policies', item.policyId);
      await requireReference('conversion_profiles', item.profileId);
      await requireReference('conversion_input_profiles', item.inputProfileId);
      await upsert('conversion_rules', {
        id: item.id,
        policy_id: item.policyId,
        position: item.position,
        enabled: +item.enabled,
        input_profile_id: item.inputProfileId,
        condition_json: JSON.stringify(item.condition),
        profile_id: item.profileId,
      });
    }
    for (const policyId of policiesWithRules) {
      const occupied = new Set(
        config.conversionRules
          .filter((rule) => rule.policyId === policyId)
          .map((rule) => rule.position),
      );
      const unmanaged = unmanagedRules.filter((rule) => rule.policyId === policyId);
      let spare = Math.max(-1, ...occupied, ...unmanaged.map((rule) => rule.position)) + 1;
      for (const rule of unmanaged) {
        const position = occupied.has(rule.position) ? spare++ : rule.position;
        occupied.add(position);
        await db
          .updateTable('conversion_rules')
          .set({ position })
          .where('id', '=', rule.id)
          .execute();
      }
    }
    for (const item of config.smartLists) {
      await requireReference('abs_servers', item.serverId);
      const owner = item.target.kind === 'playlist' ? item.target.ownerUserId : null;
      const previous = await db
        .selectFrom('smart_lists')
        .selectAll()
        .where('id', '=', item.id)
        .executeTakeFirst();
      if (
        previous &&
        (previous.server_id !== item.serverId ||
          previous.library_id !== item.libraryId ||
          previous.target_kind !== item.target.kind ||
          previous.owner_abs_user_id !== owner)
      )
        throw new Error(
          `Smart Collection ${item.id}: use a new ID when changing its server, library or target`,
        );
      await upsert(
        'smart_lists',
        {
          id: item.id,
          name: item.name,
          server_id: item.serverId,
          library_id: item.libraryId,
          target_kind: item.target.kind,
          owner_abs_user_id: owner,
          enabled: +item.enabled,
          scan_mode: item.scanMode,
          scan_interval_minutes: item.scanIntervalMinutes,
          rule_tree_json: JSON.stringify(item.rule),
          order_field: item.order.field,
          order_direction: item.order.direction,
          updated_at: now,
        },
        {
          ...timestamps,
          description: null,
          abs_target_id: null,
          status: 'pending',
          last_reconciled_at: null,
          last_error: null,
        },
      );
    }
    for (const item of config.notificationChannels) {
      const previous = await db
        .selectFrom('notification_channels')
        .selectAll()
        .where('id', '=', item.id)
        .executeTakeFirst();
      if (previous && previous.provider !== item.provider)
        throw new Error(`Channel ${item.id}: use a new ID when changing provider`);
      if (item.provider === 'discord') {
        const url = new URL(item.webhookUrl);
        if (url.protocol !== 'https:' || !['discord.com', 'discordapp.com'].includes(url.hostname))
          throw new Error(`Channel ${item.id} requires an HTTPS Discord webhook`);
      }
      const credential = item.provider === 'discord' ? item.webhookUrl : item.token;
      const secretId = credential ? await secret(credential, previous?.secret_id) : null;
      if (!credential && previous?.secret_id) oldSecrets.add(previous.secret_id);
      await upsert(
        'notification_channels',
        {
          id: item.id,
          name: item.name,
          provider: item.provider,
          enabled: +item.enabled,
          config_json: JSON.stringify(
            item.provider === 'ntfy' ? { baseUrl: item.baseUrl, topic: item.topic } : {},
          ),
          secret_id: secretId,
          updated_at: now,
        },
        timestamps,
      );
    }
    for (const item of config.notificationTemplates) {
      await validateNotificationTemplate(item.title, item.body, item.eventType);
      await upsert(
        'notification_templates',
        {
          id: item.id,
          name: item.name,
          event_type: item.eventType,
          title_liquid: item.title,
          body_liquid: item.body,
          updated_at: now,
        },
        timestamps,
      );
    }
    for (const item of config.notificationRules) {
      await requireReference('abs_servers', item.serverId);
      const condition = validateNotificationCondition(item.condition, item.eventType);
      await upsert(
        'automation_rules',
        {
          id: item.id,
          name: item.name,
          server_id: item.serverId,
          event_type: item.eventType,
          condition_json: JSON.stringify(condition),
          enabled: +item.enabled,
          updated_at: now,
        },
        timestamps,
      );
    }
    for (const item of config.notificationActions) {
      await requireReference('automation_rules', item.ruleId);
      await requireReference('notification_channels', item.channelId);
      await requireReference('notification_templates', item.templateId);
      await upsert('automation_actions', {
        id: item.id,
        rule_id: item.ruleId,
        channel_id: item.channelId,
        template_id: item.templateId,
        position: item.position,
        config_json: '{}',
      });
    }
    const actions = await db
      .selectFrom('automation_actions')
      .innerJoin('automation_rules', 'automation_rules.id', 'automation_actions.rule_id')
      .innerJoin(
        'notification_templates',
        'notification_templates.id',
        'automation_actions.template_id',
      )
      .select([
        'automation_rules.event_type as ruleEvent',
        'notification_templates.event_type as templateEvent',
      ])
      .execute();
    if (actions.some((action) => action.ruleEvent !== action.templateEvent))
      throw new Error('Notification rule and template events must match');
    for (const item of config.libraryWatches) {
      await requireReference('abs_servers', item.serverId);
      const previous = await db
        .selectFrom('library_watchers')
        .selectAll()
        .where('id', '=', item.id)
        .executeTakeFirst();
      if (
        previous &&
        (previous.server_id !== item.serverId || previous.library_id !== item.libraryId)
      )
        throw new Error(`Watcher ${item.id}: use a new ID when changing server or library`);
      await upsert(
        'library_watchers',
        {
          id: item.id,
          server_id: item.serverId,
          library_id: item.libraryId,
          enabled: +item.enabled,
          transfer_user_data: +item.transferUserData,
          scan_mode: item.scanMode,
          scan_interval_minutes: item.scanIntervalMinutes,
          deleted_at: null,
        },
        {
          created_at: now,
          library_name: item.libraryId,
          status: 'idle',
          last_scan_at: null,
          last_error: null,
          ambiguous_count: 0,
        },
      );
    }
    for (const item of config.rssFeeds) {
      await requireReference('conversion_profiles', item.profileId);
      const previous = await db
        .selectFrom('rss_proxy_feeds')
        .selectAll()
        .where('id', '=', item.id)
        .executeTakeFirst();
      const sourceId = await secret(
        JSON.stringify({
          url: item.sourceUrl,
          headers:
            item.headerName && item.headerValue ? { [item.headerName]: item.headerValue } : {},
        }),
        previous?.source_secret_id,
      );
      const token =
        previous?.token_secret_id && secrets
          ? await secrets.get(previous.token_secret_id)
          : newOpaqueToken();
      if (!token) throw new Error(`RSS feed ${item.id} has no subscription credential`);
      const tokenId = previous?.token_secret_id ?? (await secret(token));
      await upsert('rss_proxy_feeds', {
        id: item.id,
        name: item.name,
        profile_id: item.profileId,
        cache_days: item.cacheDays,
        source_secret_id: sourceId,
        token_secret_id: tokenId,
        token_hash: hashOpaqueToken(token),
      });
    }
    if (config.conversionScan)
      await upsertConfiguration(
        db,
        'app_settings',
        {
          key: 'conversion-scan-settings',
          value_json: JSON.stringify(config.conversionScan),
          updated_at: now,
        },
        {},
        'key',
      );
    if (config.rssProxy) {
      if (config.rssProxy.enabled && !secrets) throw new Error('RSS proxy requires APP_MASTER_KEY');
      await upsert('rss_proxy_settings', { id: 1, enabled: +config.rssProxy.enabled });
    }
    if (config.absMetrics) {
      const previous = await db
        .selectFrom('app_settings')
        .select('value_json')
        .where('key', '=', 'abs-metrics')
        .executeTakeFirst();
      const saved = previous ? (JSON.parse(previous.value_json) as { tokenHash?: string }) : {};
      const { scrapeToken, ...settings } = config.absMetrics;
      const tokenHash = scrapeToken
        ? createHash('sha256').update(scrapeToken).digest('hex')
        : (saved.tokenHash ?? '');
      if (settings.enabled && !tokenHash)
        throw new Error('Enabled ABS metrics requires scrapeToken');
      await upsertConfiguration(
        db,
        'app_settings',
        {
          key: 'abs-metrics',
          value_json: JSON.stringify({ ...settings, tokenHash }),
          updated_at: now,
        },
        {},
        'key',
      );
    }
    for (const id of oldSecrets) await secrets?.delete(id);
  });
}
