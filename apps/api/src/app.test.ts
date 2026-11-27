import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { createApp } from './app.js';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function testApp(prefix: string, masterKey?: string) {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  directories.push(directory);

  return createApp({
    DATA_DIR: directory,
    HOST: '127.0.0.1',
    PORT: 3000,
    AUTH_MODE: 'disabled',
    PUBLIC_URL: 'http://localhost:3000',
    OIDC_SCOPES: 'openid profile email',
    METRICS_ENABLED: true,
    LOG_LEVEL: 'fatal',
    ...(masterKey ? { APP_MASTER_KEY: masterKey } : {}),
  });
}

async function notificationTestServer(app: Awaited<ReturnType<typeof testApp>>) {
  const { EncryptedSecretRepository, SqliteServerRepository } =
    await import('@abs-toolbox/database');
  const secret = await new EncryptedSecretRepository(app.database.db, Buffer.alloc(32, 12)).save(
    'token',
  );
  return (
    await new SqliteServerRepository(app.database.db).create({
      name: 'Home',
      url: 'https://abs.example',
      adminSecretId: secret,
      adminAbsUserId: 'admin',
    })
  ).id;
}

describe('API bootstrap', () => {
  it('keeps ABS metrics opt-in with independent token authentication and validated settings', async () => {
    const app = await testApp('abs-toolbox-metrics-api-test-');
    const token = '0123456789abcdef';
    try {
      expect((await app.fastify.inject('/proxy/metrics/export')).statusCode).toBe(404);
      const initial = await app.fastify.inject('/api/proxy/metrics');
      expect((await app.fastify.inject('/api/proxy/metrics/data')).headers['cache-control']).toBe(
        'no-store',
      );
      expect((await app.fastify.inject('/api/proxy/metrics/data')).json()).toEqual({
        enabled: false,
        servers: [],
      });
      expect(initial.json()).toMatchObject({
        enabled: false,
        scanMode: 'on-reconnect',
        tokenConfigured: false,
      });
      expect(
        (
          await app.fastify.inject({
            method: 'PUT',
            url: '/api/proxy/metrics',
            payload: { enabled: true },
          })
        ).statusCode,
      ).toBe(422);
      expect(
        (
          await app.fastify.inject({
            method: 'PUT',
            url: '/api/proxy/metrics',
            payload: { scanMode: 'interval', scanIntervalMinutes: 0 },
          })
        ).statusCode,
      ).toBe(400);
      const shortToken = await app.fastify.inject({
        method: 'PUT',
        url: '/api/proxy/metrics',
        payload: { enabled: true, scrapeToken: token.slice(0, 15) },
      });
      expect(shortToken.statusCode).toBe(400);
      const saved = await app.fastify.inject({
        method: 'PUT',
        url: '/api/proxy/metrics',
        headers: { host: 'toolbox.lan:3000', origin: 'http://toolbox.lan:3000' },
        payload: { enabled: true, scrapeToken: token },
      });
      expect(saved.statusCode).toBe(200);
      expect((await app.fastify.inject('/api/proxy/metrics/data')).json()).toEqual({
        enabled: true,
        servers: [],
      });
      expect((await app.fastify.inject('/api/proxy/metrics/data?userId=reader')).statusCode).toBe(
        400,
      );
      expect(saved.body).not.toContain(token);
      const crossSite = await app.fastify.inject({
        method: 'PUT',
        url: '/api/proxy/metrics',
        headers: {
          host: 'toolbox.lan:3000',
          origin: 'http://other.lan:3000',
          'sec-fetch-site': 'cross-site',
        },
        payload: { enabled: false },
      });
      expect(crossSite.statusCode).toBe(403);
      const proxied = await app.fastify.inject({
        method: 'PUT',
        url: '/api/proxy/metrics',
        headers: {
          host: 'internal-toolbox:3000',
          origin: 'https://my-toolbox.example',
          'sec-fetch-site': 'same-origin',
        },
        payload: { enabled: true },
      });
      expect(proxied.statusCode).toBe(200);

      expect((await app.fastify.inject('/proxy/metrics/export')).statusCode).toBe(401);
      const exported = await app.fastify.inject({
        url: '/proxy/metrics/export',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(exported.statusCode).toBe(200);
      expect(exported.headers['content-type']).toContain('text/plain');
      expect((await app.fastify.inject('/metrics')).body).toContain('abs_toolbox_info');
      const rotated = 'replacement-metrics-token-at-least-32-characters';
      await app.fastify.inject({
        method: 'PUT',
        url: '/api/proxy/metrics',
        payload: { enabled: true, scrapeToken: rotated },
      });
      expect(
        (
          await app.fastify.inject({
            url: '/proxy/metrics/export',
            headers: { authorization: `Bearer ${token}` },
          })
        ).statusCode,
      ).toBe(401);
      await app.fastify.inject({
        method: 'PUT',
        url: '/api/proxy/metrics',
        payload: { enabled: false },
      });
      expect(
        (
          await app.fastify.inject({
            url: '/proxy/metrics/export',
            headers: { authorization: `Bearer ${rotated}` },
          })
        ).statusCode,
      ).toBe(404);
    } finally {
      await app.fastify.close();
    }
  });

  it('serves ready and typed status after database initialization', async () => {
    const app = await testApp('abs-toolbox-api-test-');
    try {
      const ready = await app.fastify.inject('/health/ready');
      expect(ready.statusCode).toBe(200);
      expect(ready.json()).toEqual({ status: 'ready' });
      const status = await app.fastify.inject('/api/system/status');
      expect(status.statusCode).toBe(200);
      expect(status.json()).toEqual({ ready: true, authMode: 'disabled', servers: [] });
      const metrics = await app.fastify.inject('/metrics');
      expect(metrics.statusCode).toBe(200);
      expect(metrics.body).toContain('abs_toolbox_info');
      expect(metrics.body).toContain('abs_toolbox_jobs');
    } finally {
      await app.fastify.close();
    }
  });

  it('creates and edits reusable converter profiles through the HTTP contract', async () => {
    const app = await testApp('abs-toolbox-converter-api-test-');

    try {
      const created = await app.fastify.inject({
        method: 'POST',
        url: '/api/conversions/input-profiles',
        payload: {
          name: 'MP3 stereo',
          condition: {
            codecs: ['mp3'],
            minBitrateKbps: 96,
            maxBitrateKbps: 320,
            channels: 2,
          },
        },
      });
      expect(created.statusCode).toBe(201);
      const id = z.object({ id: z.string() }).parse(created.json()).id;

      const updated = await app.fastify.inject({
        method: 'PUT',
        url: `/api/conversions/input-profiles/${id}`,
        payload: {
          name: 'High bitrate MP3',
          condition: {
            codecs: ['mp3'],
            minBitrateKbps: 128,
            maxBitrateKbps: 320,
            channels: 2,
          },
        },
      });
      expect(updated.statusCode).toBe(200);
      expect(updated.json()).toMatchObject({ id, name: 'High bitrate MP3' });

      const missing = await app.fastify.inject({
        method: 'PUT',
        url: '/api/conversions/input-profiles/missing',
        payload: {
          name: 'Missing',
          condition: { codecs: [], minBitrateKbps: null, maxBitrateKbps: null, channels: null },
        },
      });
      expect(missing.statusCode).toBe(404);

      const output = await app.fastify.inject({
        method: 'POST',
        url: '/api/conversions/profiles',
        payload: {
          name: 'Opus stereo',
          codec: 'opus',
          bitrateKbps: 64,
          channels: 2,
          embedMetadata: false,
        },
      });
      expect(output.statusCode).toBe(201);
      const outputId = z.object({ id: z.string() }).parse(output.json()).id;

      const policy = await app.fastify.inject({
        method: 'POST',
        url: '/api/conversions/policies',
        payload: {
          name: 'Default',
          serverId: null,
          libraryId: null,
          enabled: true,
          maxParallel: 1,
          startDelaySeconds: 0,
          dryRun: false,
        },
      });
      expect(policy.statusCode).toBe(201);
      const policyId = z.object({ id: z.string() }).parse(policy.json()).id;

      const createRule = () =>
        app.fastify.inject({
          method: 'POST',
          url: '/api/conversions/rules',
          payload: {
            policyId,
            position: 0,
            enabled: true,
            condition: { codecs: ['mp3'], minBitrateKbps: 96, maxBitrateKbps: 320, channels: 2 },
            inputProfileId: id,
            profileId: outputId,
          },
        });
      const first = await createRule();
      const second = await createRule();
      expect(first.statusCode).toBe(201);
      expect(second.statusCode).toBe(201);
      const firstId = z.object({ id: z.string() }).parse(first.json()).id;
      const secondId = z.object({ id: z.string() }).parse(second.json()).id;

      const moved = await app.fastify.inject({
        method: 'POST',
        url: `/api/conversions/rules/${secondId}/move`,
        payload: { direction: 'up' },
      });
      expect(moved.statusCode).toBe(200);
      expect(
        z
          .array(z.object({ id: z.string() }))
          .parse(moved.json())
          .map((rule) => rule.id),
      ).toEqual([secondId, firstId]);

      const disabled = await app.fastify.inject({
        method: 'PATCH',
        url: `/api/conversions/rules/${secondId}`,
        payload: { enabled: false },
      });
      expect(disabled.statusCode).toBe(200);
      expect(disabled.json()).toMatchObject({ id: secondId, enabled: false });

      const deleted = await app.fastify.inject({
        method: 'DELETE',
        url: `/api/conversions/rules/${secondId}`,
      });
      expect(deleted.statusCode).toBe(204);

      const otherInput = await app.fastify.inject({
        method: 'POST',
        url: '/api/conversions/input-profiles',
        payload: {
          name: 'All except Opus',
          condition: {
            codecs: [],
            excludedCodecs: ['opus'],
            minBitrateKbps: null,
            maxBitrateKbps: null,
            channels: null,
          },
        },
      });
      const otherId = z.object({ id: z.string() }).parse(otherInput.json()).id;
      const batch = await app.fastify.inject({
        method: 'POST',
        url: '/api/conversions/rules/batch',
        payload: { policyId, inputProfileIds: [id, otherId], profileId: outputId },
      });
      expect(batch.statusCode).toBe(201);
      expect(
        z
          .array(z.object({ inputProfileId: z.string(), profileId: z.string() }))
          .parse(batch.json()),
      ).toEqual([
        { inputProfileId: id, profileId: outputId },
        { inputProfileId: otherId, profileId: outputId },
      ]);
      const invalidBatch = await app.fastify.inject({
        method: 'POST',
        url: '/api/conversions/rules/batch',
        payload: { policyId, inputProfileIds: [id, 'missing'], profileId: outputId },
      });
      expect(invalidBatch.statusCode).toBe(422);
      const afterBatch = await app.fastify.inject(`/api/conversions/rules/${policyId}`);
      expect(afterBatch.json()).toHaveLength(3);
      const blockedDelete = await app.fastify.inject({
        method: 'DELETE',
        url: `/api/conversions/input-profiles/${id}`,
      });
      expect(blockedDelete.statusCode).toBe(409);
      const blockedOutput = await app.fastify.inject({
        method: 'DELETE',
        url: `/api/conversions/profiles/${outputId}`,
      });
      expect(blockedOutput.statusCode).toBe(409);
      expect(
        (
          await app.fastify.inject({
            method: 'DELETE',
            url: `/api/conversions/policies/${policyId}`,
          })
        ).statusCode,
      ).toBe(204);
      expect((await app.fastify.inject(`/api/conversions/rules/${policyId}`)).json()).toHaveLength(
        0,
      );
      expect(
        (
          await app.fastify.inject({
            method: 'DELETE',
            url: `/api/conversions/profiles/${outputId}`,
          })
        ).statusCode,
      ).toBe(204);
      expect(
        (
          await app.fastify.inject({
            method: 'DELETE',
            url: `/api/conversions/input-profiles/${id}`,
          })
        ).statusCode,
      ).toBe(204);
      expect(
        (await app.fastify.inject({ method: 'DELETE', url: '/api/conversions/runs/missing' }))
          .statusCode,
      ).toBe(404);
    } finally {
      await app.fastify.close();
    }
  });

  it('updates a notification template while validating Liquid variables', async () => {
    const app = await testApp('abs-toolbox-template-api-test-');

    try {
      const created = await app.fastify.inject({
        method: 'POST',
        url: '/api/notifications/templates',
        payload: {
          eventType: 'abs.user.media.finished',
          name: 'Finished',
          title: '{{ user.username }}',
          body: '{{ media.title }}',
        },
      });
      expect(created.statusCode).toBe(201);
      const id = z.object({ id: z.string() }).parse(created.json()).id;

      const updated = await app.fastify.inject({
        method: 'PUT',
        url: `/api/notifications/templates/${id}`,
        payload: {
          eventType: 'abs.user.media.finished',
          name: 'Finished book',
          title: '{{ user.username }}',
          body: '{{ media.title }} on {{ session.device }}',
        },
      });
      expect(updated.statusCode).toBe(200);
      expect(updated.json()).toMatchObject({ id, name: 'Finished book' });

      const invalid = await app.fastify.inject({
        method: 'PUT',
        url: `/api/notifications/templates/${id}`,
        payload: {
          eventType: 'abs.user.media.finished',
          name: 'Broken',
          title: '{{ nonexistent.variable }}',
          body: 'body',
        },
      });
      expect(invalid.statusCode).toBe(422);

      const templates = await app.fastify.inject('/api/notifications/templates');
      expect(templates.json()).toEqual([expect.objectContaining({ id, name: 'Finished book' })]);
    } finally {
      await app.fastify.close();
    }
  });

  it('edits a notification rule and primary delivery action through the HTTP contract', async () => {
    const app = await testApp(
      'abs-toolbox-rule-api-test-',
      Buffer.alloc(32, 12).toString('base64'),
    );

    try {
      const serverId = await notificationTestServer(app);
      const createChannel = (name: string) =>
        app.fastify.inject({
          method: 'POST',
          url: '/api/notifications/channels',
          payload: { provider: 'ntfy', name, baseUrl: 'https://ntfy.example', topic: name },
        });
      const family = await createChannel('family');
      const personal = await createChannel('personal');
      expect(family.statusCode).toBe(201);
      expect(personal.statusCode).toBe(201);
      const familyId = z.object({ id: z.string() }).parse(family.json()).id;
      const personalId = z.object({ id: z.string() }).parse(personal.json()).id;

      const template = await app.fastify.inject({
        method: 'POST',
        url: '/api/notifications/templates',
        payload: {
          eventType: 'abs.user.media.finished',
          name: 'Finished',
          title: 'Finished',
          body: '{{ media.title }}',
        },
      });
      const templateId = z.object({ id: z.string() }).parse(template.json()).id;
      const condition = {
        type: 'predicate',
        predicate: { field: 'userId', operator: 'is', value: 'alice' },
      };
      const created = await app.fastify.inject({
        method: 'POST',
        url: '/api/notifications/automations',
        payload: {
          name: 'Book finished',
          eventType: 'abs.user.media.finished',
          serverId,
          condition,
          enabled: true,
          channelId: familyId,
          templateId,
        },
      });
      expect(created.statusCode).toBe(201);
      const ruleId = z.object({ id: z.string() }).parse(created.json()).id;

      const updated = await app.fastify.inject({
        method: 'PUT',
        url: `/api/notifications/automations/${ruleId}`,
        payload: {
          name: 'Alice finished a book',
          eventType: 'abs.user.media.finished',
          serverId,
          condition: {
            type: 'group',
            operator: 'and',
            children: [
              condition,
              {
                type: 'predicate',
                predicate: { field: 'libraryId', operator: 'is', value: 'library' },
              },
            ],
          },
          enabled: false,
          channelId: personalId,
          templateId,
        },
      });
      expect(updated.statusCode).toBe(200);
      expect(updated.json()).toMatchObject({
        id: ruleId,
        name: 'Alice finished a book',
        enabled: false,
      });

      const actions = await app.fastify.inject(`/api/notifications/rules/${ruleId}/actions`);
      expect(actions.json()).toEqual([
        expect.objectContaining({ ruleId, channelId: personalId, templateId }),
      ]);
    } finally {
      await app.fastify.close();
    }
  });

  it('keeps, replaces, and removes encrypted channel credentials', async () => {
    const app = await testApp(
      'abs-toolbox-channel-api-test-',
      Buffer.alloc(32, 4).toString('base64'),
    );

    try {
      const created = await app.fastify.inject({
        method: 'POST',
        url: '/api/notifications/channels',
        payload: {
          provider: 'ntfy',
          name: 'Family',
          baseUrl: 'https://ntfy.example',
          topic: 'books',
          token: 'first-token',
        },
      });
      expect(created.statusCode).toBe(201);
      const id = z.object({ id: z.string() }).parse(created.json()).id;

      const update = (body: Record<string, unknown>) =>
        app.fastify.inject({
          method: 'PUT',
          url: `/api/notifications/channels/${id}`,
          payload: body,
        });
      const details = {
        provider: 'ntfy',
        name: 'Family books',
        baseUrl: 'https://ntfy.example',
        topic: 'books',
      };

      expect((await update(details)).json()).toMatchObject({ id, secretConfigured: true });
      expect((await update({ ...details, token: 'second-token' })).statusCode).toBe(200);
      expect(
        (
          app.database.sqlite.prepare('SELECT COUNT(*) AS count FROM secrets').get() as {
            count: number;
          }
        ).count,
      ).toBe(1);

      const removed = await update({ ...details, removeSecret: true });
      expect(removed.statusCode).toBe(200);
      expect(removed.json()).toMatchObject({ id, secretConfigured: false });
      expect(
        (
          app.database.sqlite.prepare('SELECT COUNT(*) AS count FROM secrets').get() as {
            count: number;
          }
        ).count,
      ).toBe(0);
    } finally {
      await app.fastify.close();
    }
  });
});

it('deletes notification rules, channels and templates through the HTTP contract', async () => {
  const app = await testApp('abs-toolbox-delete-api-', Buffer.alloc(32, 15).toString('base64'));
  try {
    const serverId = await notificationTestServer(app);
    const channel = (
      await app.fastify.inject({
        method: 'POST',
        url: '/api/notifications/channels',
        payload: {
          provider: 'ntfy',
          name: 'Family',
          baseUrl: 'https://ntfy.example',
          topic: 'family',
          token: 'private',
        },
      })
    ).json() as { id: string };
    const template = (
      await app.fastify.inject({
        method: 'POST',
        url: '/api/notifications/templates',
        payload: {
          eventType: 'abs.user.media.finished',
          name: 'Finished',
          title: 'Finished',
          body: 'Book',
        },
      })
    ).json() as { id: string };
    const rule = (
      await app.fastify.inject({
        method: 'POST',
        url: '/api/notifications/automations',
        payload: {
          name: 'Finished',
          eventType: 'abs.user.media.finished',
          serverId,
          condition: { type: 'group', operator: 'and', children: [] },
          enabled: true,
          channelId: channel.id,
          templateId: template.id,
        },
      })
    ).json() as { id: string };
    const remove = (kind: string, id: string) =>
      app.fastify.inject({ method: 'DELETE', url: `/api/notifications/${kind}/${id}` });
    expect((await remove('channels', channel.id)).statusCode).toBe(409);
    expect((await remove('templates', template.id)).statusCode).toBe(409);
    expect((await remove('rules', rule.id)).statusCode).toBe(204);
    expect((await remove('templates', template.id)).statusCode).toBe(204);
    expect((await remove('channels', channel.id)).statusCode).toBe(204);
    expect((await remove('rules', rule.id)).statusCode).toBe(404);
    expect(app.database.sqlite.prepare('SELECT COUNT(*) AS count FROM secrets').get()).toEqual({
      count: 1,
    });
  } finally {
    await app.fastify.close();
  }
});

it('reclassifies historic ABS events and removes a Smart Collection configuration', async () => {
  const app = await testApp('abs-toolbox-events-api-', Buffer.alloc(32, 16).toString('base64'));
  try {
    const {
      EncryptedSecretRepository,
      SqliteServerRepository,
      SqliteAbsEventRepository,
      SqliteSmartListRepository,
    } = await import('@abs-toolbox/database');
    const secret = await new EncryptedSecretRepository(app.database.db, Buffer.alloc(32, 16)).save(
      'token',
    );
    const server = await new SqliteServerRepository(app.database.db).create({
      name: 'Home',
      url: 'https://abs.example',
      adminSecretId: secret,
      adminAbsUserId: 'vito',
    });
    const events = new SqliteAbsEventRepository(app.database.db);
    const receivedAt = '2026-01-01T00:00:00.000Z';
    await events.record({
      id: 'historic-collection',
      serverId: server.id,
      connectionKind: 'admin',
      userId: 'vito',
      eventName: 'collection_added',
      validation: 'unknown',
      audience: null,
      payload: { id: 'collection' },
      domainEvent: null,
      receivedAt,
    });
    await events.record({
      id: 'historic-online',
      serverId: server.id,
      connectionKind: 'admin',
      userId: 'vito',
      eventName: 'user_online',
      validation: 'unknown',
      audience: null,
      payload: { id: 'alice', username: 'Alice', session: null },
      domainEvent: null,
      receivedAt,
    });
    const history = (await app.fastify.inject('/api/events')).json() as {
      eventName: string;
      validation: string;
      domainEvent: unknown;
    }[];
    expect(history.find((event) => event.eventName === 'collection_added')).toMatchObject({
      validation: 'valid',
      domainEvent: {
        type: 'abs.collection.added',
        collectionId: 'collection',
        occurredAt: receivedAt,
      },
    });
    expect(history.find((event) => event.eventName === 'user_online')).toMatchObject({
      validation: 'valid',
      domainEvent: { type: 'abs.user.presence.changed', userId: 'alice', online: true },
    });
    const lists = new SqliteSmartListRepository(app.database.db);
    const list = await lists.create({
      serverId: server.id,
      name: 'Fantasy',
      target: { kind: 'collection', libraryId: 'library' },
      rule: { type: 'predicate', predicate: { field: 'genre', operator: 'is', value: 'Fantasy' } },
      order: { field: 'title', direction: 'asc' },
      enabled: false,
    });
    await lists.saveMembership(list.id, new Set(['book']));
    expect(
      (await app.fastify.inject({ method: 'DELETE', url: `/api/smart-lists/${list.id}` }))
        .statusCode,
    ).toBe(204);
    expect(await lists.get(list.id)).toBeNull();
    expect(await lists.getMembership(list.id)).toEqual(new Set());
    expect(
      (await app.fastify.inject({ method: 'DELETE', url: `/api/smart-lists/${list.id}` }))
        .statusCode,
    ).toBe(404);
  } finally {
    await app.fastify.close();
  }
});

it('persists one validated conversion scan schedule for every policy', async () => {
  const app = await testApp('abs-toolbox-conversion-scan-');
  try {
    expect((await app.fastify.inject('/api/conversions/scan-settings')).json()).toEqual({
      scanMode: 'manual',
      scanIntervalMinutes: 60,
    });
    const updated = await app.fastify.inject({
      method: 'PUT',
      url: '/api/conversions/scan-settings',
      payload: { scanMode: 'interval', scanIntervalMinutes: 5 },
    });
    expect(updated.statusCode).toBe(200);
    expect((await app.fastify.inject('/api/conversions/scan-settings')).json()).toEqual({
      scanMode: 'interval',
      scanIntervalMinutes: 5,
    });
    expect(
      (
        await app.fastify.inject({
          method: 'PUT',
          url: '/api/conversions/scan-settings',
          payload: { scanMode: 'interval', scanIntervalMinutes: 0 },
        })
      ).statusCode,
    ).toBe(400);
  } finally {
    await app.fastify.close();
  }
});
