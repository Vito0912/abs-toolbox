import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../app.js';
import { readProxyFeed } from './network.js';
import { convertProxyAudio } from './audio.js';
vi.mock('./audio.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./audio.js')>()),
  convertProxyAudio: vi.fn(),
}));

vi.mock('./network.js', () => ({
  validateProxyUrl: vi.fn(async (value: string) => new URL(value)),
  readProxyFeed: vi.fn(),
}));
const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
  vi.clearAllMocks();
});

async function testApp(masterKey = true) {
  const directory = await mkdtemp(join(tmpdir(), 'toolbox-rss-test-'));
  directories.push(directory);
  return createApp({
    DATA_DIR: directory,
    HOST: '127.0.0.1',
    PORT: 3000,
    AUTH_MODE: 'disabled',
    PUBLIC_URL: 'https://toolbox.example',
    OIDC_SCOPES: 'openid',
    METRICS_ENABLED: false,
    LOG_LEVEL: 'fatal',
    APP_MASTER_KEY: masterKey ? Buffer.alloc(32, 19).toString('base64') : undefined,
  });
}

describe('RSS proxy API', () => {
  it('requires a master key to enable and defaults to disabled', async () => {
    const app = await testApp(false);
    try {
      expect((await app.fastify.inject('/api/proxy/rss')).json()).toEqual({
        enabled: false,
        configured: false,
        feeds: [],
      });
      expect(
        (
          await app.fastify.inject({
            method: 'PUT',
            url: '/api/proxy/rss',
            payload: { enabled: true },
          })
        ).statusCode,
      ).toBe(422);
      expect((await app.fastify.inject('/rss/invalid/feed.xml')).statusCode).toBe(404);
      expect(readProxyFeed).not.toHaveBeenCalled();
    } finally {
      await app.fastify.close();
    }
  });
  it('edits feeds and output profiles without revoking subscriptions, preserves headers, and validates cache days', async () => {
    const app = await testApp();
    try {
      const makeProfile = async (name: string) =>
        (
          await app.fastify.inject({
            method: 'POST',
            url: '/api/conversions/profiles',
            payload: { name, codec: 'aac', bitrateKbps: 64, channels: 2, embedMetadata: true },
          })
        ).json();
      const first = await makeProfile('First');
      const second = await makeProfile('Second');
      const created = await app.fastify.inject({
        method: 'POST',
        url: '/api/proxy/rss/feeds',
        payload: {
          name: 'Original',
          profileId: first.id,
          sourceUrl: 'https://public.example/old',
          headerName: 'Authorization',
          headerValue: 'Bearer private-token',
        },
      });
      const feed = created.json();
      expect(feed.cacheDays).toBe(0);
      const details = await app.fastify.inject(`/api/proxy/rss/feeds/${feed.id}`);
      expect(details.headers['cache-control']).toBe('no-store');
      expect(details.json()).toMatchObject({
        sourceConfigured: true,
        headerNames: ['Authorization'],
        cacheDays: 0,
      });
      expect(details.body).not.toContain('private-token');
      expect(details.json()).not.toHaveProperty('sourceUrl');
      const updated = await app.fastify.inject({
        method: 'PUT',
        url: `/api/proxy/rss/feeds/${feed.id}`,
        payload: {
          name: 'Edited',
          profileId: second.id,
          sourceUrl: 'https://public.example/new',
          cacheDays: 3,
          keepExistingHeader: true,
        },
      });
      expect(updated.statusCode).toBe(200);
      expect(updated.json()).toMatchObject({
        id: feed.id,
        name: 'Edited',
        profileId: second.id,
        cacheDays: 3,
        subscriptionUrl: feed.subscriptionUrl,
      });
      const editedProfile = await app.fastify.inject({
        method: 'PUT',
        url: `/api/conversions/profiles/${second.id}`,
        payload: {
          name: 'Updated output',
          codec: 'opus',
          bitrateKbps: 48,
          channels: 1,
          embedMetadata: true,
        },
      });
      expect(editedProfile.statusCode).toBe(200);
      await app.fastify.inject({
        method: 'PUT',
        url: '/api/proxy/rss',
        payload: { enabled: true },
      });
      vi.mocked(readProxyFeed).mockResolvedValue({
        url: 'https://public.example/new',
        xml: '<rss><channel><title>Feed</title></channel></rss>',
      });
      await app.fastify.inject(new URL(feed.subscriptionUrl).pathname);
      expect(readProxyFeed).toHaveBeenLastCalledWith('https://public.example/new', {
        Authorization: 'Bearer private-token',
      });
      const invalid = await app.fastify.inject({
        method: 'PUT',
        url: `/api/proxy/rss/feeds/${feed.id}`,
        payload: {
          name: 'Invalid',
          profileId: second.id,
          sourceUrl: 'https://public.example/new',
          cacheDays: -1,
        },
      });
      expect(invalid.statusCode).toBe(400);
      const missingProfile = await app.fastify.inject({
        method: 'PUT',
        url: `/api/proxy/rss/feeds/${feed.id}`,
        payload: { name: 'Invalid', profileId: 'missing', sourceUrl: 'https://public.example/new' },
      });
      expect(missingProfile.statusCode).toBe(422);
      expect((await app.fastify.inject('/api/proxy/rss')).json().feeds[0].name).toBe('Edited');
      const cleared = await app.fastify.inject({
        method: 'PUT',
        url: `/api/proxy/rss/feeds/${feed.id}`,
        payload: {
          name: 'Edited',
          profileId: second.id,
          sourceUrl: 'https://public.example/new',
          cacheDays: 0,
        },
      });
      expect(cleared.statusCode).toBe(200);
      expect(
        (await app.fastify.inject(`/api/proxy/rss/feeds/${feed.id}`)).json().headerNames,
      ).toEqual([]);
      expect(await app.database.db.selectFrom('secrets').selectAll().execute()).toHaveLength(2);
    } finally {
      await app.fastify.close();
    }
  });

  it('removes zero-day converted audio after delivery and after an invalid range', async () => {
    const app = await testApp();
    const paths: string[] = [];
    try {
      const profile = (
        await app.fastify.inject({
          method: 'POST',
          url: '/api/conversions/profiles',
          payload: {
            name: 'Podcast',
            codec: 'aac',
            bitrateKbps: 64,
            channels: 2,
            embedMetadata: true,
          },
        })
      ).json();
      const feed = (
        await app.fastify.inject({
          method: 'POST',
          url: '/api/proxy/rss/feeds',
          payload: {
            name: 'Books',
            profileId: profile.id,
            sourceUrl: 'https://public.example/feed',
          },
        })
      ).json();
      await app.fastify.inject({
        method: 'PUT',
        url: '/api/proxy/rss',
        payload: { enabled: true },
      });
      vi.mocked(readProxyFeed).mockResolvedValue({
        url: 'https://public.example/feed',
        xml: '<rss><channel><item><enclosure url="https://public.example/audio.mp3" type="audio/mpeg" length="10"/></item></channel></rss>',
      });
      vi.mocked(convertProxyAudio).mockImplementation(async () => {
        const directory = await mkdtemp(join(tmpdir(), 'rss-audio-delivery-'));
        directories.push(directory);
        const path = join(directory, 'audio.m4b');
        paths.push(path);
        await writeFile(path, 'converted-audio');
        return { path, mime: 'audio/mp4', size: 15 };
      });
      const xml = await app.fastify.inject(new URL(feed.subscriptionUrl).pathname);
      const enclosure = xml.body.match(/url="([^"]+\/audio\?source=[^"]+)"/)?.[1];
      expect(enclosure).toBeDefined();
      const url = new URL(enclosure!.replaceAll('&amp;', '&'));
      const response = await app.fastify.inject(url.pathname + url.search);
      expect(response.statusCode).toBe(200);
      expect(response.body).toBe('converted-audio');
      await vi.waitFor(async () => expect(access(paths[0]!)).rejects.toThrow());
      const invalid = await app.fastify.inject({
        url: url.pathname + url.search,
        headers: { range: 'bytes=999-1000' },
      });
      expect(invalid.statusCode).toBe(416);
      await expect(access(paths[1]!)).rejects.toThrow();
      expect(convertProxyAudio).toHaveBeenCalledTimes(2);
    } finally {
      await app.fastify.close();
    }
  });

  it('encrypts credentials, gates delivery, seals enclosures, and revokes deleted subscriptions', async () => {
    const app = await testApp();
    try {
      const profile = (
        await app.fastify.inject({
          method: 'POST',
          url: '/api/conversions/profiles',
          payload: {
            name: 'Podcast',
            codec: 'opus',
            bitrateKbps: 48,
            channels: 1,
            embedMetadata: true,
          },
        })
      ).json();
      const result = await app.fastify.inject({
        method: 'POST',
        url: '/api/proxy/rss/feeds',
        payload: {
          name: 'Books',
          profileId: profile.id,
          sourceUrl: 'https://public.example/feed?token=source-secret',
          headerName: 'Authorization',
          headerValue: 'Bearer private-header-secret',
        },
      });
      expect(result.statusCode).toBe(201);
      const feed = result.json();
      expect(feed).not.toHaveProperty('sourceUrl');
      const details = await app.fastify.inject(`/api/proxy/rss/feeds/${feed.id}`);
      expect(details.body).not.toContain('source-secret');
      expect(details.json()).not.toHaveProperty('sourceUrl');
      const retained = await app.fastify.inject({
        method: 'PUT',
        url: `/api/proxy/rss/feeds/${feed.id}`,
        payload: { name: 'Books', profileId: profile.id, keepExistingHeader: true },
      });
      expect(retained.statusCode).toBe(200);
      expect(JSON.stringify(feed)).not.toContain('private-header-secret');
      const stored = await app.database.db
        .selectFrom('rss_proxy_feeds')
        .selectAll()
        .executeTakeFirstOrThrow();
      expect(JSON.stringify(stored)).not.toContain('source-secret');
      expect(JSON.stringify(stored)).not.toContain('private-header-secret');
      const token = new URL(feed.subscriptionUrl).pathname.split('/')[2];
      expect(JSON.stringify(stored)).not.toContain(token);
      expect((await app.fastify.inject(new URL(feed.subscriptionUrl).pathname)).statusCode).toBe(
        404,
      );
      expect(readProxyFeed).not.toHaveBeenCalled();
      await app.fastify.inject({
        method: 'PUT',
        url: '/api/proxy/rss',
        payload: { enabled: true },
      });
      vi.mocked(readProxyFeed).mockResolvedValue({
        xml: '<rss version="2.0"><channel><title>Books</title><item><guid>book</guid><enclosure url="https://public.example/audio.mp3?token=audio-secret" length="10" type="audio/mpeg"/></item></channel></rss>',
        url: 'https://public.example/feed',
      });
      const rss = await app.fastify.inject(new URL(feed.subscriptionUrl).pathname);
      expect(rss.statusCode).toBe(200);
      expect(readProxyFeed).toHaveBeenCalledWith(
        'https://public.example/feed?token=source-secret',
        { Authorization: 'Bearer private-header-secret' },
      );
      expect(rss.headers['content-type']).toContain('application/rss+xml');
      expect(rss.body).toContain(`/rss/${token}/audio?source=`);
      expect(rss.body).not.toContain('audio-secret');
      expect((await app.fastify.inject(`/rss/${token}/audio?source=tampered`)).statusCode).toBe(
        404,
      );
      expect(
        (
          await app.fastify.inject({
            method: 'DELETE',
            url: `/api/conversions/profiles/${profile.id}`,
          })
        ).statusCode,
      ).toBe(409);
      expect(
        (await app.fastify.inject({ method: 'DELETE', url: `/api/proxy/rss/feeds/${feed.id}` }))
          .statusCode,
      ).toBe(204);
      expect((await app.fastify.inject(new URL(feed.subscriptionUrl).pathname)).statusCode).toBe(
        404,
      );
      const secrets = await app.database.db.selectFrom('secrets').selectAll().execute();
      expect(secrets).toEqual([]);
    } finally {
      await app.fastify.close();
    }
  });
});
