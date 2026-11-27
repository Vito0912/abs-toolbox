import {
  SqliteServerRepository,
  SqliteAbsUserRepository,
  SqliteConversionRepository,
  SqliteSmartListRepository,
  SqliteNotificationRepository,
  SqliteLibraryWatchRepository,
  SqliteRssProxyRepository,
  SqliteAbsMetricsRepository,
  EncryptedSecretRepository,
  parseMasterKey,
  type DatabaseHandle,
} from '@abs-toolbox/database';
import { createHash } from 'node:crypto';
import { stringify } from 'yaml';
import {
  configurationDocument,
  resourceKinds,
  type ResourceKind,
  type DeclarativeConfig,
} from './declarative-schema.js';

type ExportEntry = Record<string, unknown> & { id: string };
export type ExportResources = Record<ResourceKind, ExportEntry[]>;
const envReference = (kind: string, id: string, field: string) => ({
  env: `${`TOOLBOX_${kind}_${id}_${field}`.replace(/[^A-Za-z0-9_]/g, '_').toUpperCase()}_${createHash(
    'sha256',
  )
    .update(JSON.stringify([kind, id, field]))
    .digest('hex')
    .slice(0, 8)
    .toUpperCase()}`,
});

export async function configurationResources(
  database: DatabaseHandle,
  masterKey?: string,
  configured: DeclarativeConfig | null = null,
): Promise<ExportResources> {
  const db = database.db;
  const servers = new SqliteServerRepository(db);
  const users = new SqliteAbsUserRepository(db);
  const conversions = new SqliteConversionRepository(db);
  const notifications = new SqliteNotificationRepository(db);
  const secrets = masterKey ? new EncryptedSecretRepository(db, parseMasterKey(masterKey)) : null;
  const policies = await conversions.policies();
  const rules = await notifications.rules();
  const channels = await notifications.channels();
  const feeds = await new SqliteRssProxyRepository(db).feeds();
  const result: ExportResources = {
    servers: await Promise.all(
      (await servers.list()).map(async (server) => ({
        id: server.id,
        name: server.name,
        url: server.url,
        adminApiToken: envReference('servers', server.id, 'adminApiToken'),
        capture: {
          mode: await users.captureMode(server.id),
          selectedUserIds: (await users.users(server.id))
            .filter((user) => user.selected)
            .map((user) => user.userId),
          revokeManagedTokens:
            configured?.servers.find((entry) => entry.id === server.id)?.capture
              ?.revokeManagedTokens ?? true,
        },
      })),
    ),
    conversionInputProfiles: (await conversions.inputProfiles()).map((profile) => ({ ...profile })),
    conversionProfiles: (await conversions.profiles()).map((profile) => ({ ...profile })),
    conversionPolicies: policies.map((policy) => ({ ...policy })),
    conversionRules: (await Promise.all(policies.map((policy) => conversions.rules(policy.id))))
      .flat()
      .map((rule) => ({ ...rule })),
    smartLists: (await new SqliteSmartListRepository(db).list()).map((list) => ({
      id: list.id,
      name: list.name,
      serverId: list.serverId,
      libraryId: list.target.libraryId,
      target:
        list.target.kind === 'collection'
          ? { kind: 'collection' }
          : { kind: 'playlist', ownerUserId: list.target.ownerUserId },
      rule: list.rule,
      order: list.order,
      enabled: list.enabled,
      scanMode: list.scanMode,
      scanIntervalMinutes: list.scanIntervalMinutes,
    })),
    notificationChannels: channels.map((channel) => ({
      id: channel.id,
      name: channel.name,
      enabled: channel.enabled,
      provider: channel.provider,
      ...(channel.provider === 'discord'
        ? { webhookUrl: envReference('channels', channel.id, 'webhookUrl') }
        : {
            ...channel.config,
            ...(channel.secretId ? { token: envReference('channels', channel.id, 'token') } : {}),
          }),
    })),
    notificationTemplates: (await notifications.templates()).map((template) => ({ ...template })),
    notificationRules: rules.map((rule) => ({ ...rule })),
    notificationActions: (await Promise.all(rules.map((rule) => notifications.actions(rule.id))))
      .flat()
      .map((action) => ({ ...action })),
    libraryWatches: (await new SqliteLibraryWatchRepository(db).list()).map((watcher) => ({
      id: watcher.id,
      serverId: watcher.serverId,
      libraryId: watcher.libraryId,
      enabled: watcher.enabled,
      transferUserData: watcher.transferUserData,
      scanMode: watcher.scanMode,
      scanIntervalMinutes: watcher.scanIntervalMinutes,
    })),
    rssFeeds: await Promise.all(
      feeds.map(async (feed) => {
        const saved = secrets ? await secrets.get(feed.source_secret_id) : null;
        const source = saved ? (JSON.parse(saved) as { headers?: Record<string, string> }) : {};
        const headerName = Object.keys(source.headers ?? {})[0];
        return {
          id: feed.id,
          name: feed.name,
          profileId: feed.profile_id,
          cacheDays: feed.cache_days,
          sourceUrl: envReference('rss', feed.id, 'sourceUrl'),
          ...(headerName
            ? { headerName, headerValue: envReference('rss', feed.id, 'headerValue') }
            : {}),
        };
      }),
    ),
  };
  return result;
}

export function selectExportResources(
  resources: ExportResources,
  kind: ResourceKind,
  id: string,
): Partial<ExportResources> {
  const selected = new Map<string, { kind: ResourceKind; entry: ExportEntry }>();
  function add(kind: ResourceKind, id: unknown, includeChildren = false) {
    if (typeof id !== 'string') return;
    const key = `${kind}:${id}`;
    if (selected.has(key)) return;
    const entry = resources[kind].find((entry) => entry.id === id);
    if (!entry) throw new Error('Configuration entry or dependency not found');
    selected.set(key, { kind, entry });
    if ('serverId' in entry) add('servers', entry.serverId);
    if (kind === 'conversionRules') {
      add('conversionPolicies', entry.policyId);
      add('conversionProfiles', entry.profileId);
      add('conversionInputProfiles', entry.inputProfileId);
    }
    if (kind === 'conversionPolicies' && includeChildren)
      resources.conversionRules
        .filter((rule) => rule.policyId === id)
        .forEach((rule) => add('conversionRules', rule.id));
    if (kind === 'notificationRules' && includeChildren)
      resources.notificationActions
        .filter((action) => action.ruleId === id)
        .forEach((action) => add('notificationActions', action.id));
    if (kind === 'notificationActions') {
      add('notificationRules', entry.ruleId);
      add('notificationChannels', entry.channelId);
      add('notificationTemplates', entry.templateId);
    }
    if (kind === 'rssFeeds') add('conversionProfiles', entry.profileId);
  }
  add(kind, id, true);
  return Object.fromEntries(
    resourceKinds
      .map(
        (kind) =>
          [
            kind,
            [...selected.values()].filter((item) => item.kind === kind).map((item) => item.entry),
          ] as const,
      )
      .filter(([, entries]) => entries.length),
  );
}

export async function exportConfiguration(
  database: DatabaseHandle,
  masterKey?: string,
  kind?: ResourceKind,
  id?: string,
  configured: DeclarativeConfig | null = null,
) {
  const resources = await configurationResources(database, masterKey, configured);
  const entries = kind && id ? selectExportResources(resources, kind, id) : resources;
  let settings = {};
  if (!kind) {
    const metrics = await new SqliteAbsMetricsRepository(database.db).settings();
    settings = {
      conversionScan: await new SqliteConversionRepository(database.db).scanSettings(),
      rssProxy: { enabled: await new SqliteRssProxyRepository(database.db).enabled() },
      absMetrics: {
        enabled: metrics.enabled,
        scanMode: metrics.scanMode,
        scanIntervalMinutes: metrics.scanIntervalMinutes,
        ...(metrics.tokenHash
          ? { scrapeToken: envReference('metrics', 'settings', 'scrapeToken') }
          : {}),
      },
    };
  }
  return (
    '# Secrets are environment references. Set the named variables before loading.\n' +
    stringify(configurationDocument({ version: 1, ...settings, ...entries }), { lineWidth: 100 })
  );
}
