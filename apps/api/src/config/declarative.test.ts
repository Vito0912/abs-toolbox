import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import Fastify from 'fastify';
import { registerConfigurationRoutes } from './routes.js';
import {
  openDatabase,
  SqliteConversionRepository,
  EncryptedSecretRepository,
  parseMasterKey,
} from '@abs-toolbox/database';
import { applyDeclarativeConfig } from './declarative.js';
import { configurationDocument, parseDeclarativeConfig } from './declarative-schema.js';
import { exportConfiguration } from './export.js';
import { readYamlFile, resolveEnvironment } from './yaml.js';
import { readConfig } from './index.js';
import { createApp } from '../app.js';

function parseResources(input: Record<string, unknown>) {
  return parseDeclarativeConfig(configurationDocument(input));
}

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function temporary() {
  const directory = await mkdtemp(join(tmpdir(), 'toolbox-config-'));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
async function database() {
  const db = await openDatabase(':memory:');
  cleanup.push(() => db.close());
  return db;
}
const condition = { codecs: ['mp3'], minBitrateKbps: null, maxBitrateKbps: null, channels: null };
const profile = {
  id: 'aac',
  name: 'AAC',
  codec: 'aac',
  bitrateKbps: 64,
  channels: 1,
  embedMetadata: true,
};
const policy = {
  id: 'books',
  name: 'Books',
  serverId: null,
  libraryId: null,
  enabled: true,
  maxParallel: 2,
  startDelaySeconds: 60,
  dryRun: true,
};
const rule = {
  id: 'mp3-to-aac',
  policyId: 'books',
  position: 0,
  enabled: true,
  condition,
  inputProfileId: null,
  profileId: 'aac',
};
const masterKey = randomBytes(32).toString('base64');

it('loads YAML settings, explicit environment references, and environment overrides', async () => {
  const filename = join(await temporary(), 'config.yaml');
  await writeFile(
    filename,
    'version: 1\nsettings:\n  PORT: 4000\n  METRICS_ENABLED: false\n  APP_MASTER_KEY: { env: TEST_MASTER_KEY }\n',
  );
  const config = readConfig({ CONFIG_FILE: filename, TEST_MASTER_KEY: masterKey, PORT: '5000' });
  expect(config.PORT).toBe(5000);
  expect(config.METRICS_ENABLED).toBe(false);
  expect(config.APP_MASTER_KEY).toBe(masterKey);
  expect(resolveEnvironment('{{ event.title }} ${LITERAL}', {})).toBe(
    '{{ event.title }} ${LITERAL}',
  );
  expect(() => readYamlFile(filename, {})).toThrow('TEST_MASTER_KEY');
  const example = readYamlFile(
    new URL('../../../../toolbox.example.yaml', import.meta.url).pathname,
    { ABS_ADMIN_TOKEN: 'token' },
  );
  expect(parseDeclarativeConfig(example).conversionRules).toHaveLength(1);
  await writeFile(filename, 'version: 1\nversion: 1\n');
  expect(() => readYamlFile(filename)).toThrow('Invalid YAML');
  await writeFile(filename, 'version: 1\nsettings: &settings {}\nservers: [*settings]\n');
  expect(() => readYamlFile(filename)).toThrow('Invalid YAML');
});

it('rejects unknown keys, duplicate identities and invalid rules without echoing credentials', () => {
  expect(() => parseDeclarativeConfig({ version: 1, conversionProfiles: [] })).toThrow(
    'conversionProfiles',
  );
  expect(() =>
    parseDeclarativeConfig({ version: 1, conversion: { profiles: [profile], inputProvides: [] } }),
  ).toThrow('inputProvides');
  expect(
    parseDeclarativeConfig({ version: 1, conversion: { profiles: [profile] } }).conversionProfiles,
  ).toEqual([profile]);
  expect(() => parseResources({ version: 1, servres: [] })).toThrow('servres');
  expect(() => parseResources({ version: 1, conversionProfiles: [profile, profile] })).toThrow(
    'Duplicate IDs',
  );
  expect(() =>
    parseResources({ version: 1, conversionProfiles: [{ ...profile, bitrateKbps: -1 }] }),
  ).toThrow('bitrateKbps');
  expect(() =>
    parseResources({ version: 1, conversionRules: [rule, { ...rule, id: 'second' }] }),
  ).toThrow('Duplicate conversion rule position');
  expect(() =>
    parseResources({
      version: 1,
      servers: [
        { id: 'abs', name: 'ABS', url: 'secret-invalid-url', adminApiToken: 'private-token' },
      ],
    }),
  ).not.toThrow(/private-token|secret-invalid-url/);
});

it('updates stable identities, preserves runtime history and rolls back invalid imports', async () => {
  const db = await database();
  const config = parseResources({
    version: 1,
    servers: [{ id: 'external', name: 'ABS', url: 'http://abs:80', adminApiToken: 'token' }],
    conversionProfiles: [profile],
    conversionPolicies: [policy],
    conversionRules: [rule],
  });
  await applyDeclarativeConfig(db, config, masterKey);
  const repository = new SqliteConversionRepository(db.db);
  const run = await repository.createRun({
    serverId: 'external',
    libraryItemId: 'item',
    itemTitle: 'Book',
    policyId: policy.id,
    profileId: profile.id,
    source: { codec: 'mp3', bitrateKbps: 128, channels: 2 },
    status: 'succeeded',
  });
  await applyDeclarativeConfig(
    db,
    parseResources({ ...config, conversionProfiles: [{ ...profile, name: 'Updated' }] }),
    masterKey,
  );
  expect(await repository.profiles()).toEqual([{ ...profile, name: 'Updated' }]);
  expect((await repository.runs()).map((entry) => entry.id)).toContain(run.id);
  const invalid = parseResources({
    ...config,
    conversionProfiles: [{ ...profile, name: 'Must roll back' }],
    conversionRules: [{ ...rule, profileId: 'missing' }],
  });
  await expect(applyDeclarativeConfig(db, invalid, masterKey)).rejects.toThrow('missing');
  expect((await repository.profiles())[0]?.name).toBe('Updated');
  expect(await repository.rules(policy.id)).toEqual([rule]);
});

it('reconciles configured rule order while preserving other positions across restarts', async () => {
  const db = await database();
  const base = {
    version: 1,
    conversionProfiles: [profile],
    conversionPolicies: [policy],
    conversionRules: [rule],
  };
  await applyDeclarativeConfig(db, parseResources(base));
  const repository = new SqliteConversionRepository(db.db);
  const uiRule = await repository.saveRule({ ...rule, position: 1 });
  await applyDeclarativeConfig(db, parseResources(base));
  await applyDeclarativeConfig(db, parseResources(base));
  expect((await repository.rules(policy.id)).map(({ id, position }) => ({ id, position }))).toEqual(
    [
      { id: rule.id, position: 0 },
      { id: uiRule.id, position: 1 },
    ],
  );
  const reordered = parseResources({
    ...base,
    conversionRules: [
      { ...rule, position: 1 },
      { ...uiRule, position: 0 },
    ],
  });
  await applyDeclarativeConfig(db, reordered);
  await applyDeclarativeConfig(db, reordered);
  expect((await repository.rules(policy.id)).map(({ id, position }) => ({ id, position }))).toEqual(
    [
      { id: uiRule.id, position: 0 },
      { id: rule.id, position: 1 },
    ],
  );
});

it('keeps secrets encrypted, exports dependencies without secrets, and reloads exported YAML', async () => {
  const db = await database();
  const config = parseResources({
    version: 1,
    servers: [
      {
        id: 'abs',
        name: 'ABS',
        url: 'http://abs:80',
        adminApiToken: 'private-admin-token',
        capture: { mode: 'disabled', selectedUserIds: [], revokeManagedTokens: false },
      },
    ],
    conversionProfiles: [profile],
    conversionInputProfiles: [{ id: 'input', name: 'MP3', condition }],
    conversionScan: { scanMode: 'manual' },
    rssProxy: { enabled: true },
    absMetrics: { enabled: true, scrapeToken: 'private-metrics-secret' },
    conversionPolicies: [{ ...policy, serverId: 'abs' }],
    conversionRules: [rule],
    notificationChannels: [
      {
        id: 'ntfy',
        name: 'ntfy',
        provider: 'ntfy',
        baseUrl: 'https://ntfy.sh',
        topic: 'books',
        token: 'private-ntfy-token',
      },
    ],
    smartLists: [
      {
        id: 'fantasy',
        name: 'Fantasy',
        serverId: 'abs',
        libraryId: 'library',
        target: { kind: 'collection' },
        rule: {
          type: 'predicate',
          predicate: { field: 'genre', operator: 'is', value: 'Fantasy' },
        },
        order: { field: 'title', direction: 'asc' },
      },
    ],
    libraryWatches: [{ id: 'watch', serverId: 'abs', libraryId: 'library' }],
    notificationTemplates: [
      {
        id: 'finished',
        name: 'Finished',
        eventType: 'abs.user.media.finished',
        title: '{{ user.username }} finished a book',
        body: '{{ media.title }}',
      },
    ],
    notificationRules: [
      {
        id: 'notify',
        name: 'Notify',
        serverId: 'abs',
        eventType: 'abs.user.media.finished',
        condition: { type: 'group', operator: 'and', children: [] },
        enabled: true,
      },
    ],
    notificationActions: [
      { id: 'send', ruleId: 'notify', channelId: 'ntfy', templateId: 'finished', position: 0 },
    ],
    rssFeeds: [
      {
        id: 'rss',
        name: 'RSS',
        sourceUrl: 'https://example.com/feed?token=private-rss-token',
        headerName: 'Authorization',
        headerValue: 'private-header',
        profileId: 'aac',
      },
    ],
  });
  await applyDeclarativeConfig(db, config, masterKey);
  const secretsBefore = await db.db.selectFrom('secrets').selectAll().execute();
  await db.db
    .updateTable('smart_lists')
    .set({ abs_target_id: 'collection-in-abs', status: 'up-to-date' })
    .where('id', '=', 'fantasy')
    .execute();
  const rssBefore = await db.db.selectFrom('rss_proxy_feeds').selectAll().execute();
  expect(JSON.stringify(secretsBefore)).not.toContain('private-admin-token');
  await applyDeclarativeConfig(db, config, masterKey);
  expect(await db.db.selectFrom('secrets').selectAll().execute()).toHaveLength(
    secretsBefore.length,
  );
  expect(await db.db.selectFrom('rss_proxy_feeds').selectAll().execute()).toEqual(rssBefore);
  expect(
    await db.db
      .selectFrom('smart_lists')
      .select(['abs_target_id', 'status'])
      .where('id', '=', 'fantasy')
      .executeTakeFirst(),
  ).toEqual({ abs_target_id: 'collection-in-abs', status: 'up-to-date' });
  await new SqliteConversionRepository(db.db).saveRule({ ...rule, position: 1 });
  const yaml = await exportConfiguration(db, masterKey, 'conversionRules', rule.id);
  expect(
    z.object({ conversion: z.object({ rules: z.array(z.unknown()) }) }).parse(parse(yaml))
      .conversion.rules,
  ).toHaveLength(1);
  expect(yaml).toContain('adminApiToken:');
  expect(yaml).toContain('policies:');
  expect(yaml).toContain('conversion:');
  expect(yaml).not.toContain('conversionRules:');
  expect(yaml).not.toContain('private-');
  const all = await exportConfiguration(db, masterKey, undefined, undefined, config);
  expect(
    z
      .object({
        servers: z.array(z.object({ capture: z.object({ revokeManagedTokens: z.boolean() }) })),
      })
      .parse(parse(all)).servers[0]?.capture.revokeManagedTokens,
  ).toBe(false);
  expect(all).not.toContain('private-');
  expect(all).toContain('{{ user.username }}');
  const env: NodeJS.ProcessEnv = {};
  function fill(value: unknown): void {
    if (!value || typeof value !== 'object') return;
    if ('env' in value && typeof value.env === 'string') {
      env[value.env] = value.env.includes('SOURCEURL')
        ? 'https://example.com/feed'
        : 'replacement-secret';
    } else Object.values(value).forEach(fill);
  }
  const exported: unknown = parse(all);
  fill(exported);
  const reloaded = parseDeclarativeConfig(resolveEnvironment(exported, env));
  const fresh = await database();
  await applyDeclarativeConfig(fresh, reloaded, masterKey);
  expect((await new SqliteConversionRepository(fresh.db).rules(policy.id))[0]?.id).toBe(rule.id);
  const server = await fresh.db.selectFrom('abs_servers').selectAll().executeTakeFirstOrThrow();
  expect(
    await new EncryptedSecretRepository(fresh.db, parseMasterKey(masterKey)).get(
      server.admin_secret_id,
    ),
  ).toBe('replacement-secret');
  const http = Fastify({ logger: false });
  cleanup.push(() => http.close());
  registerConfigurationRoutes(http, fresh, reloaded, masterKey);
  const mutations = [
    ['PUT', '/api/servers/:id', '/api/servers/abs'],
    ['PUT', '/api/servers/:id/user-capture', '/api/servers/abs/user-capture'],
    ['PUT', '/api/conversions/profiles/:id', '/api/conversions/profiles/aac'],
    ['PUT', '/api/conversions/input-profiles/:id', '/api/conversions/input-profiles/input'],
    ['PUT', '/api/conversions/policies/:id', '/api/conversions/policies/books'],
    ['PATCH', '/api/conversions/rules/:id', '/api/conversions/rules/mp3-to-aac'],
    ['PUT', '/api/conversions/scan-settings', '/api/conversions/scan-settings'],
    ['PUT', '/api/smart-lists/:id', '/api/smart-lists/fantasy'],
    ['PUT', '/api/library-watches/:id', '/api/library-watches/watch'],
    ['PUT', '/api/notifications/channels/:id', '/api/notifications/channels/ntfy'],
    ['PUT', '/api/notifications/templates/:id', '/api/notifications/templates/finished'],
    ['PATCH', '/api/notifications/rules/:id', '/api/notifications/rules/notify'],
    ['PUT', '/api/notifications/automations/:id', '/api/notifications/automations/notify'],
    ['POST', '/api/notifications/actions', '/api/notifications/actions'],
    ['PUT', '/api/proxy/rss', '/api/proxy/rss'],
    ['PUT', '/api/proxy/rss/feeds/:id', '/api/proxy/rss/feeds/rss'],
    ['PUT', '/api/proxy/metrics', '/api/proxy/metrics'],
  ] as const;
  for (const [method, path] of mutations)
    http.route({ method, url: path, handler: async () => ({ changed: true }) });
  for (const path of [
    '/api/notifications/channels/:id/test',
    '/api/library-watches/:id/scan',
    '/api/smart-lists/:id/reconcile',
  ])
    http.post(path, async () => ({ queued: true }));
  for (const [method, , url] of mutations)
    expect(
      (await http.inject({ method, url, payload: { ruleId: 'notify' } })).statusCode,
      url,
    ).toBe(409);
  for (const url of [
    '/api/notifications/channels/ntfy/test',
    '/api/library-watches/watch/scan',
    '/api/smart-lists/fantasy/reconcile',
  ])
    expect((await http.inject({ method: 'POST', url })).statusCode, url).toBe(200);
});

it('enforces UI ownership at the API, prevents indirect rule changes, and unlocks removed entries', async () => {
  const directory = await temporary();
  const filename = join(directory, 'config.yaml');
  await writeFile(
    filename,
    stringify(
      configurationDocument({ version: 1, conversionProfiles: [profile], conversionRules: [rule] }),
    ),
  );
  const seed = await openDatabase(join(directory, 'toolbox.sqlite'));
  await applyDeclarativeConfig(seed, parseResources({ version: 1, conversionPolicies: [policy] }));
  await seed.close();
  let app = await createApp(
    readConfig({ DATA_DIR: directory, CONFIG_FILE: filename, LOG_LEVEL: 'fatal' }),
  );
  cleanup.push(() => app.fastify.close());
  expect(
    (
      await app.fastify.inject({
        method: 'PUT',
        url: '/api/conversions/profiles/aac',
        payload: profile,
      })
    ).statusCode,
  ).toBe(409);
  expect(
    (await app.fastify.inject({ method: 'DELETE', url: '/api/conversions/policies/books' }))
      .statusCode,
  ).toBe(409);
  expect(
    (
      await app.fastify.inject({
        method: 'PATCH',
        url: '/api/conversions/rules/mp3-to-aac',
        payload: { enabled: false },
      })
    ).statusCode,
  ).toBe(409);
  const other = await new SqliteConversionRepository(app.database.db).saveRule({
    ...rule,
    position: 1,
  });
  expect(
    (
      await app.fastify.inject({
        method: 'POST',
        url: `/api/conversions/rules/${other.id}/move`,
        payload: { direction: 'up' },
      })
    ).statusCode,
  ).toBe(409);
  expect(
    (
      await app.fastify.inject({
        url: '/api/configuration/export?kind=conversionRules&id=mp3-to-aac',
      })
    ).headers['content-type'],
  ).toContain('application/yaml');
  const state = z
    .object({ managed: z.array(z.unknown()) })
    .parse((await app.fastify.inject({ url: '/api/configuration' })).json());
  expect(state.managed).toContainEqual({ kind: 'conversionProfiles', id: 'aac' });
  await app.fastify.close();
  await writeFile(filename, 'version: 1\n');
  app = await createApp(
    readConfig({ DATA_DIR: directory, CONFIG_FILE: filename, LOG_LEVEL: 'fatal' }),
  );
  expect(
    z
      .object({ managed: z.array(z.unknown()) })
      .parse((await app.fastify.inject({ url: '/api/configuration' })).json()).managed,
  ).toEqual([]);
  expect(
    (
      await app.fastify.inject({
        method: 'PUT',
        url: '/api/conversions/profiles/aac',
        payload: { ...profile, name: 'Editable' },
      })
    ).statusCode,
  ).toBe(200);
});
