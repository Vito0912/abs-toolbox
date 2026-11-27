import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, rename, cp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { AbsRestClient } from '@abs-toolbox/abs/rest';
import { watchBookSchema } from '@abs-toolbox/automation/library-watch';
import { watchMoveSchema } from '@abs-toolbox/contracts/api';
import { createApp } from '../../app.js';
import type { ToolboxApp } from '../../types.js';

const run = promisify(execFile);
const image = 'ghcr.io/advplyr/audiobookshelf:2.37.1';
const directory = await mkdtemp(join(tmpdir(), 'toolbox-podman-move-'));
const reportPath = `${directory}-report.json`;
const originalFetch = globalThis.fetch;
const identitySchema = z.object({ id: z.string() });
const itemSchema = watchBookSchema.extend({ path: z.string() });
const report: Record<string, unknown> = { image, startedAt: new Date().toISOString(), cases: [] };
const requests: Array<{ phase: string; method: string; path: string }> = [];
let phase = 'setup';
let containerId: string | undefined;
let app: ToolboxApp | undefined;
let absUrl = '';
let rootToken = '';
let watcherId = '';

async function waitFor<T>(
  label: string,
  check: () => Promise<T | false>,
  timeout = 90_000,
): Promise<T> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await check();
    if (value !== false) return value;
    await delay(400);
  }
  throw new Error(`Timed out: ${label}`);
}
async function request(
  path: string,
  method = 'GET',
  body?: unknown,
  token = rootToken,
): Promise<unknown> {
  const response = await originalFetch(`${absUrl}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Test ABS ${method} ${path}: HTTP ${response.status}`);
  const text = await response.text();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}
async function toolbox(
  path: string,
  method: 'GET' | 'POST' | 'PUT' = 'GET',
  body?: Record<string, unknown>,
) {
  assert(app);
  const response = await app.fastify.inject({
    method,
    url: path,
    ...(body ? { payload: body } : {}),
  });
  if (response.statusCode >= 400)
    throw new Error(
      `Toolbox ${method} ${path}: HTTP ${response.statusCode}: ${z.object({ error: z.string() }).safeParse(response.json()).data?.error ?? 'request failed'}`,
    );
  const result: unknown = response.json();
  return result;
}
async function inventory(libraryId: string) {
  return z
    .object({
      results: z.array(
        z.object({
          id: z.string(),
          isMissing: z.boolean(),
          media: z.object({ metadata: z.object({ title: z.string() }) }),
        }),
      ),
    })
    .parse(await request(`/api/libraries/${libraryId}/items?limit=100`)).results;
}
async function expanded(itemId: string) {
  return itemSchema.parse(await request(`/api/items/${itemId}?expanded=1`));
}
async function history() {
  return z.array(watchMoveSchema).parse(await toolbox(`/api/library-watches/${watcherId}/history`));
}
async function audio(title: string) {
  const path = join(directory, 'media', 'source', 'Test Author', title);
  await mkdir(path, { recursive: true });
  await run('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=30',
    '-c:a',
    'aac',
    '-b:a',
    '32k',
    '-metadata',
    `album=${title}`,
    '-metadata',
    'artist=Test Author',
    '-metadata',
    'title=Chapter One',
    join(path, 'book.m4b'),
  ]);
  return path;
}
function inventoryReads() {
  return requests.filter(
    (entry) =>
      entry.phase === 'events' &&
      (/\/libraries\/[^/]+\/items/.test(entry.path) || entry.path === '/api/items/batch/get'),
  );
}

try {
  for (const name of [
    'config',
    'metadata',
    'toolbox',
    'media/source',
    'media/destination',
    'media/staging',
  ])
    await mkdir(join(directory, name), { recursive: true });
  const titles = ['Same Inode Book', 'New Inode Book', 'Within Library Book'];
  for (const title of titles) await audio(title);
  const started = await run('podman', [
    'run',
    '--detach',
    '--pull=missing',
    '--name',
    `toolbox-move-${randomUUID()}`,
    '-p',
    '127.0.0.1::80',
    '-v',
    `${join(directory, 'config')}:/config:Z`,
    '-v',
    `${join(directory, 'metadata')}:/metadata:Z`,
    '-v',
    `${join(directory, 'media')}:/audiobooks:Z`,
    image,
  ]);
  containerId = started.stdout.trim();
  const port = await run('podman', ['port', containerId, '80/tcp']);
  absUrl = `http://${port.stdout.trim()}`;
  await waitFor('ABS ready', async () => {
    try {
      return (await originalFetch(`${absUrl}/status`)).ok;
    } catch {
      return false;
    }
  });
  const status = z
    .object({ serverVersion: z.string().optional(), version: z.string().optional() })
    .passthrough()
    .parse(await request('/status'));
  report.absVersion = status.serverVersion ?? status.version ?? '2.37.1';
  const password = randomBytes(24).toString('base64url');
  await request('/init', 'POST', { newRoot: { username: 'toolbox-test-root', password } }, '');
  const login = z
    .object({
      user: z
        .object({
          id: z.string(),
          token: z.string().optional(),
          accessToken: z.string().optional(),
        })
        .passthrough(),
      accessToken: z.string().optional(),
    })
    .parse(await request('/login', 'POST', { username: 'toolbox-test-root', password }, ''));
  rootToken = login.accessToken ?? login.user.accessToken ?? login.user.token ?? '';
  assert(rootToken, 'ABS initialization returned no temporary access token');
  const admin = new AbsRestClient(absUrl, rootToken);
  const permanentRoot = await admin.createUserApiKey(login.user.id, 'isolated test root');
  rootToken = permanentRoot.token;
  const libraries = [];
  for (const name of ['source', 'destination']) {
    libraries.push(
      identitySchema.parse(
        await request('/api/libraries', 'POST', {
          name: `Test ${name}`,
          folders: [{ fullPath: `/audiobooks/${name}` }],
          mediaType: 'book',
          settings: { disableWatcher: false },
        }),
      ),
    );
  }
  const sourceLibrary = libraries[0]!;
  const targetLibrary = libraries[1]!;
  await request(`/api/libraries/${sourceLibrary.id}/scan`, 'POST');
  const initial = await waitFor('initial ABS scan of generated audio', async () => {
    const items = await inventory(sourceLibrary.id);
    return items.length === titles.length ? items : false;
  });
  const readerPassword = randomBytes(24).toString('base64url');
  const reader = z.object({ user: identitySchema }).parse(
    await request('/api/users', 'POST', {
      username: 'move-reader',
      password: readerPassword,
      type: 'user',
      isActive: true,
      permissions: { accessAllLibraries: true, accessAllTags: true },
    }),
  ).user;
  const readerKey = await new AbsRestClient(absUrl, rootToken).createUserApiKey(
    reader.id,
    'test progress seeding',
  );
  const readerClient = new AbsRestClient(absUrl, readerKey.token);
  for (const entry of initial) {
    const book = await expanded(entry.id);
    const sessionId = randomUUID();
    await readerClient.importListeningSession({
      id: sessionId,
      userId: reader.id,
      libraryItemId: book.id,
      libraryId: book.libraryId,
      bookId: book.media.id,
      mediaType: 'book',
      episodeId: null,
      duration: book.media.audioFiles[0]!.duration,
      currentTime: 12,
      startTime: 0,
      timeListening: 12,
      startedAt: Date.now() - 180_000,
      updatedAt: Date.now() - 120_000,
      deviceInfo: { clientName: 'Toolbox Podman test', deviceId: 'isolated-smoke' },
    });
    await readerClient.writeProgress(book.id, {
      libraryItemId: book.id,
      duration: book.media.audioFiles[0]!.duration,
      currentTime: 12,
      progress: 12 / book.media.audioFiles[0]!.duration,
      isFinished: false,
      startedAt: Date.now() - 180_000,
    });
  }
  globalThis.fetch = async (input, init) => {
    const outgoing =
      input instanceof Request && init === undefined ? input : new Request(input, init);
    if (new URL(outgoing.url).origin === absUrl)
      requests.push({ phase, method: outgoing.method, path: new URL(outgoing.url).pathname });
    return originalFetch(input, init);
  };
  app = await createApp({
    DATA_DIR: join(directory, 'toolbox'),
    HOST: '127.0.0.1',
    PORT: 3000,
    AUTH_MODE: 'disabled',
    PUBLIC_URL: 'http://localhost:3000',
    APP_MASTER_KEY: randomBytes(32).toString('base64'),
    OIDC_SCOPES: 'openid',
    METRICS_ENABLED: false,
    LOG_LEVEL: 'fatal',
  });
  const server = identitySchema.parse(
    await toolbox('/api/servers', 'POST', {
      name: 'isolated Podman ABS',
      url: absUrl,
      adminApiToken: rootToken,
    }),
  );
  await toolbox(`/api/servers/${server.id}/user-capture`, 'PUT', {
    mode: 'selected',
    selectedUserIds: [reader.id],
    revokeManagedTokens: true,
  });
  watcherId = identitySchema.parse(
    await toolbox('/api/library-watches', 'POST', {
      serverId: server.id,
      libraryId: sourceLibrary.id,
      enabled: true,
      transferUserData: true,
      scanMode: 'manual',
    }),
  ).id;
  phase = 'baseline';
  await toolbox(`/api/library-watches/${watcherId}/scan`, 'POST');
  await waitFor('Toolbox baseline complete', async () =>
    z
      .array(z.object({ id: z.string(), lastScanAt: z.string().nullable(), status: z.string() }))
      .parse(await toolbox('/api/library-watches'))
      .some(
        (watcher) =>
          watcher.id === watcherId && watcher.lastScanAt !== null && watcher.status === 'idle',
      ),
  );
  phase = 'events';
  console.log(
    'Real ABS initialized; baseline saved. Moving actual audio directories with filesystem watching enabled.',
  );
  const results: Array<Record<string, unknown>> = [];
  report.cases = results;
  const currentItems = new Map(initial.map((item) => [item.media.metadata.title, item]));
  for (const [index, title] of [...titles, titles[0]!].entries()) {
    const original = currentItems.get(title);
    assert(original, `Generated book missing: ${title}`);
    const originalSession = (
      await new AbsRestClient(absUrl, rootToken).listeningSessions(reader.id)
    ).find((session) => session.libraryItemId === original.id);
    assert(originalSession, 'Original listening session missing before move');
    const from = join(
      directory,
      'media',
      index === 3 ? 'destination' : 'source',
      'Test Author',
      title,
    );
    const before = await stat(join(from, 'book.m4b'));
    let destination: string;
    if (index === 2) {
      destination = join(directory, 'media', 'source', 'Test Author', `${title} Renamed`);
      await rename(from, destination);
    } else {
      destination = join(
        directory,
        'media',
        index === 3 ? 'source' : 'destination',
        'Test Author',
        title,
      );
      await mkdir(join(directory, 'media', 'destination', 'Test Author'), { recursive: true });
      if (index !== 1) await rename(from, destination);
      else {
        const staging = join(directory, 'media', 'staging', title);
        await cp(from, staging, { recursive: true });
        await rm(from, { recursive: true });
        await waitFor('source missing event before copy arrival', async () => {
          const old = await expanded(original.id);
          return old.isMissing;
        });
        await rename(staging, destination);
      }
    }
    const after = await stat(join(destination, 'book.m4b'));
    assert.equal(
      before.ino === after.ino,
      index !== 1,
      'Test did not exercise expected inode behavior',
    );
    const item = await waitFor(`ABS watcher notices ${title}`, async () => {
      const library = index >= 2 ? sourceLibrary.id : targetLibrary.id;
      const items = await inventory(library);
      for (const candidate of items.filter((entry) => !entry.isMissing)) {
        const book = await expanded(candidate.id);
        if (book.path === destination.replace(join(directory, 'media'), '/audiobooks')) return book;
      }
      return false;
    });
    let handling = 'ABS preserved item identity';
    if (item.id !== original.id) {
      await waitFor(`Toolbox transfers ${title}`, async () => {
        const move = (await history()).find(
          (entry) => entry.sourceId === original.id && entry.targetId === item.id,
        );
        return move?.status === 'completed' ? move : false;
      });
      handling = 'Toolbox transferred progress and sessions';
    }
    currentItems.set(title, item);
    const progress = (await new AbsRestClient(absUrl, rootToken).userProgress(reader.id)).find(
      (record) => record.libraryItemId === item.id,
    );
    assert(
      progress && Math.abs((progress.currentTime ?? 0) - 12) < 0.1,
      'Playback position was not preserved',
    );
    const sessions = await new AbsRestClient(absUrl, rootToken).listeningSessions(reader.id);
    const moved = sessions.filter((session) => session.libraryItemId === item.id);
    assert.equal(moved.length, 1, 'Listening history was lost or duplicated');
    assert.equal(moved[0]!.timeListening, 12);
    if (item.id !== original.id)
      assert(
        !sessions.some((session) => session.id === originalSession.id),
        'Original session remained after verified transfer',
      );
    results.push({
      title,
      scenario:
        index === 3
          ? 'return to original library'
          : index === 2
            ? 'within-library rename'
            : 'cross-library move',
      sourceItemId: original.id,
      targetItemId: item.id,
      sourceInode: before.ino,
      targetInode: after.ino,
      sameInode: before.ino === after.ino,
      sameItemId: item.id === original.id,
      handling,
      progressSeconds: progress.currentTime,
      listeningSeconds: moved[0]!.timeListening,
    });
    console.log(
      `PASS ${title}: ${handling}; inode ${before.ino === after.ino ? 'preserved' : 'changed'}.`,
    );
  }
  assert.deepEqual(
    inventoryReads(),
    [],
    'Toolbox made full inventory requests during WebSocket move handling',
  );
  report.inventoryRequestsDuringEvents = inventoryReads().length;
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.error = error instanceof Error ? error.message : String(error);
  if (app && watcherId) {
    report.watcherHistory = await history().catch(() => []);
    report.watchers = await toolbox('/api/library-watches').catch(() => []);
    report.jobs = await toolbox('/api/jobs').catch(() => []);
    report.events = await app.database.db
      .selectFrom('abs_event_log')
      .select(['event_name', 'payload_json'])
      .orderBy('received_at', 'desc')
      .limit(20)
      .execute()
      .catch(() => []);
  }
  console.error(`FAIL: ${report.error}`);
  process.exitCode = 1;
} finally {
  globalThis.fetch = originalFetch;
  if (app) await app.fastify.close();
  if (containerId) await run('podman', ['rm', '--force', containerId]);
  await rm(directory, { recursive: true, force: true });
  report.finishedAt = new Date().toISOString();
  report.requests = requests;
  await writeFile(reportPath, JSON.stringify(report, null, 2), { mode: 0o600 });
  console.log(`Report: ${reportPath}`);
}
