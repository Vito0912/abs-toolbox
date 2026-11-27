import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteAuthRepository } from '@abs-toolbox/database';
import { createApp } from './app.js';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('OIDC API boundary', () => {
  it('requires a session and same-origin writes while leaving health accessible', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'abs-toolbox-oidc-test-'));
    directories.push(directory);

    const app = await createApp({
      DATA_DIR: directory,
      HOST: '127.0.0.1',
      PORT: 3000,
      PUBLIC_URL: 'https://toolbox.example.test',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER_URL: 'https://issuer.example.test',
      OIDC_CLIENT_ID: 'toolbox',
      OIDC_CLIENT_SECRET: 'secret',
      OIDC_SCOPES: 'openid profile email',
      OIDC_ALLOWED_SUBJECTS: 'alice',
      METRICS_ENABLED: true,
      LOG_LEVEL: 'fatal',
    });

    try {
      expect((await app.fastify.inject('/health/ready')).statusCode).toBe(200);
      expect((await app.fastify.inject('/metrics')).statusCode).toBe(401);
      expect((await app.fastify.inject('/api/system/status')).statusCode).toBe(401);

      const auth = new SqliteAuthRepository(app.database.db);
      const user = await auth.upsertUser(
        'https://issuer.example.test',
        'alice',
        'Alice',
        'alice@example.test',
      );
      const token = await auth.createSession(user.id);
      const cookie = `toolbox_session=${token}`;

      const blocked = await auth.upsertUser('https://issuer.example.test', 'bob', 'Bob', null);
      const blockedToken = await auth.createSession(blocked.id);
      expect(
        (
          await app.fastify.inject({
            url: '/api/proxy/rss',
            headers: { cookie: `toolbox_session=${blockedToken}` },
          })
        ).statusCode,
      ).toBe(401);
      expect((await app.fastify.inject('/api/proxy/rss')).statusCode).toBe(401);
      expect((await app.fastify.inject({ url: '/metrics', headers: { cookie } })).statusCode).toBe(
        200,
      );

      expect((await app.fastify.inject('/api/proxy/metrics')).statusCode).toBe(401);
      expect((await app.fastify.inject('/api/proxy/metrics/data')).statusCode).toBe(401);
      const scrapeToken = 'oidc-independent-scrape-token-with-at-least-32-characters';
      const enabledMetrics = await app.fastify.inject({
        method: 'PUT',
        url: '/api/proxy/metrics',
        headers: { cookie, origin: 'https://toolbox.example.test' },
        payload: { enabled: true, scrapeToken },
      });
      expect(enabledMetrics.statusCode).toBe(200);
      const alternateOriginHeaders = {
        host: 'internal-toolbox:3000',
        origin: 'https://alternate-toolbox.example',
        'sec-fetch-site': 'same-origin',
      };
      expect(
        (
          await app.fastify.inject({
            method: 'PUT',
            url: '/api/proxy/metrics',
            headers: alternateOriginHeaders,
            payload: { enabled: true },
          })
        ).statusCode,
      ).toBe(401);
      expect(
        (
          await app.fastify.inject({
            method: 'PUT',
            url: '/api/proxy/metrics',
            headers: { ...alternateOriginHeaders, cookie },
            payload: { enabled: true },
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await app.fastify.inject({
            method: 'PUT',
            url: '/api/proxy/metrics',
            headers: { ...alternateOriginHeaders, cookie, 'sec-fetch-site': 'cross-site' },
            payload: { enabled: false },
          })
        ).statusCode,
      ).toBe(403);

      expect(
        (await app.fastify.inject({ url: '/proxy/metrics/export', headers: { cookie } }))
          .statusCode,
      ).toBe(401);
      expect(
        (
          await app.fastify.inject({
            url: '/proxy/metrics/export',
            headers: { authorization: `Bearer ${scrapeToken}` },
          })
        ).statusCode,
      ).toBe(200);

      const me = await app.fastify.inject({ method: 'GET', url: '/api/me', headers: { cookie } });
      expect(me.statusCode).toBe(200);
      expect(me.json()).toMatchObject({ displayName: 'Alice', authMode: 'oidc' });

      const body = {
        name: 'AAC 64k',
        codec: 'aac',
        bitrateKbps: 64,
        channels: 2,
        embedMetadata: true,
      };
      const rejected = await app.fastify.inject({
        method: 'POST',
        url: '/api/conversions/profiles',
        headers: { cookie },
        payload: body,
      });
      expect(rejected.statusCode).toBe(403);

      const accepted = await app.fastify.inject({
        method: 'POST',
        url: '/api/conversions/profiles',
        headers: { cookie, origin: 'https://toolbox.example.test' },
        payload: body,
      });
      expect(accepted.statusCode).toBe(201);
    } finally {
      await app.fastify.close();
    }
  });
});
