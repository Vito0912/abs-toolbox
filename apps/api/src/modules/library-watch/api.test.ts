import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { libraryWatchSchema } from '@abs-toolbox/contracts/api';
import { EncryptedSecretRepository, SqliteServerRepository } from '@abs-toolbox/database';
import { createApp } from '../../app.js';

afterEach(() => vi.unstubAllGlobals());

it('exposes library watcher configuration and rejects invalid scopes through the HTTP contract', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'abs-toolbox-watch-api-'));
  const key = Buffer.alloc(32, 17);
  const app = await createApp({
    DATA_DIR: directory,
    HOST: '127.0.0.1',
    PORT: 15474,
    AUTH_MODE: 'disabled',
    PUBLIC_URL: 'http://127.0.0.1:15474',
    OIDC_SCOPES: 'openid profile email',
    METRICS_ENABLED: false,
    LOG_LEVEL: 'fatal',
    APP_MASTER_KEY: key.toString('base64'),
  });
  try {
    const adminSecretId = await new EncryptedSecretRepository(app.database.db, key).save('token');
    const server = await new SqliteServerRepository(app.database.db).create({
      name: 'Home',
      url: 'http://abs.test',
      adminSecretId,
      adminAbsUserId: 'admin',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ libraries: [{ id: 'library', name: 'Audiobooks' }] })),
    );

    expect((await app.fastify.inject('/api/library-watches')).json()).toEqual([]);
    const input = {
      serverId: server.id,
      libraryId: 'library',
      enabled: false,
      transferUserData: true,
    };
    const created = await app.fastify.inject({
      method: 'POST',
      url: '/api/library-watches',
      payload: input,
    });
    expect(created.statusCode).toBe(201);
    const watcher = libraryWatchSchema.parse(created.json());
    expect(watcher).toMatchObject({
      ...input,
      libraryName: 'Audiobooks',
      status: 'idle',
      scanIntervalMinutes: 60,
    });
    const duplicate = await app.fastify.inject({
      method: 'POST',
      url: '/api/library-watches',
      payload: input,
    });
    expect(duplicate.statusCode).toBe(422);
    const invalid = await app.fastify.inject({
      method: 'POST',
      url: '/api/library-watches',
      payload: { ...input, libraryId: 'another-server-library' },
    });
    expect(invalid.statusCode).toBe(422);
    const update = await app.fastify.inject({
      method: 'PUT',
      url: `/api/library-watches/${watcher.id}`,
      payload: { enabled: false, transferUserData: false, scanIntervalMinutes: 120 },
    });
    expect(update.statusCode).toBe(200);
    expect(libraryWatchSchema.parse(update.json())).toMatchObject({
      transferUserData: false,
      scanIntervalMinutes: 120,
    });
    const invalidInterval = await app.fastify.inject({
      method: 'PUT',
      url: `/api/library-watches/${watcher.id}`,
      payload: { enabled: false, transferUserData: false, scanIntervalMinutes: 0 },
    });
    expect(invalidInterval.statusCode).toBe(400);
    const preserveInterval = await app.fastify.inject({
      method: 'PUT',
      url: `/api/library-watches/${watcher.id}`,
      payload: { enabled: false, transferUserData: false },
    });
    expect(preserveInterval.json()).toMatchObject({ scanIntervalMinutes: 120 });
    expect((await app.fastify.inject(`/api/library-watches/${watcher.id}/history`)).json()).toEqual(
      [],
    );
    expect(
      (await app.fastify.inject({ method: 'POST', url: `/api/library-watches/${watcher.id}/scan` }))
        .statusCode,
    ).toBe(422);
    expect(
      (
        await app.fastify.inject({
          method: 'PUT',
          url: '/api/library-watches/missing',
          payload: { enabled: false, transferUserData: false },
        })
      ).statusCode,
    ).toBe(404);
    const deleted = await app.fastify.inject({
      method: 'DELETE',
      url: `/api/library-watches/${watcher.id}`,
    });
    expect(deleted.statusCode).toBe(204);
    expect((await app.fastify.inject('/api/library-watches')).json()).toEqual([]);
    expect(
      (await app.fastify.inject({ method: 'DELETE', url: `/api/library-watches/${watcher.id}` }))
        .statusCode,
    ).toBe(404);
    const recreated = await app.fastify.inject({
      method: 'POST',
      url: '/api/library-watches',
      payload: input,
    });
    expect(recreated.statusCode).toBe(201);
    expect(recreated.json()).toMatchObject({ id: watcher.id, scanIntervalMinutes: 60 });
  } finally {
    await app.fastify.close();
    await rm(directory, { recursive: true, force: true });
  }
});
