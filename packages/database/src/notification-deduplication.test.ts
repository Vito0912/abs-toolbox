import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import {
  openDatabase,
  EncryptedSecretRepository,
  SqliteServerRepository,
  SqliteNotificationRepository,
} from './index.js';

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function fixture(filename = ':memory:') {
  const handle = await openDatabase(filename);
  cleanup.push(() => handle.close());
  const secretId = await new EncryptedSecretRepository(handle.db, Buffer.alloc(32, 1)).save(
    'secret',
  );
  const server = await new SqliteServerRepository(handle.db).create({
    name: 'ABS',
    url: 'http://abs.test',
    adminSecretId: secretId,
    adminAbsUserId: 'admin',
  });
  const repository = new SqliteNotificationRepository(handle.db);
  const channel = await repository.saveChannel({
    name: 'Discord',
    provider: 'discord',
    enabled: true,
    config: {},
    secretId,
  });
  const template = await repository.saveTemplate({
    name: 'Log',
    eventType: 'abs.socket.log',
    title: 'Log',
    body: '{{ payload.message }}',
  });
  const rule = await repository.createAutomation({
    name: 'Logs',
    serverId: server.id,
    eventType: template.eventType,
    enabled: true,
    condition: { type: 'group', operator: 'and', children: [] },
    channelId: channel.id,
    templateId: template.id,
  });
  const action = (await repository.actions(rule.id))[0]!;
  return { handle, repository, rule, action, channel, template, server, secretId };
}
const message = { title: 'Log', body: 'Hello' };
const key = [{ key: 'same-message', windowMs: 30_000 }];
const now = new Date('2026-11-27T12:00:00Z');

it('atomically collapses concurrent duplicates, even from separate rules targeting the same channel', async () => {
  const { handle, repository, rule, action } = await fixture();
  const other = await repository.createAutomation({
    ...rule,
    name: 'Other rule',
    channelId: action.channelId,
    templateId: action.templateId,
  });
  const otherAction = (await repository.actions(other.id))[0]!;
  const results = await Promise.all([
    repository.enqueueDelivery(rule.id, action, {}, message, key, now),
    repository.enqueueDelivery(other.id, otherAction, {}, message, key, now),
    repository.enqueueDelivery(rule.id, action, {}, message, key, now),
  ]);
  expect(results.filter(Boolean)).toHaveLength(1);
  expect(await repository.deliveries()).toHaveLength(1);
  expect(await handle.db.selectFrom('jobs').selectAll().execute()).toHaveLength(1);
  expect(await handle.db.selectFrom('notification_dedupe_keys').selectAll().execute()).toHaveLength(
    1,
  );
  expect(
    JSON.parse(
      (await handle.db.selectFrom('jobs').select('payload_json').executeTakeFirstOrThrow())
        .payload_json,
    ),
  ).toMatchObject({ message });
});

it('allows changed messages, other channels and later repeated events', async () => {
  const { handle, repository, rule, action, secretId } = await fixture();
  expect(await repository.enqueueDelivery(rule.id, action, {}, message, key, now)).toBe(true);
  expect(
    await repository.enqueueDelivery(
      rule.id,
      action,
      {},
      message,
      key,
      new Date(now.getTime() + 29_999),
    ),
  ).toBe(false);
  expect(
    await repository.enqueueDelivery(
      rule.id,
      action,
      {},
      message,
      key,
      new Date(now.getTime() + 30_000),
    ),
  ).toBe(true);
  const channel = await repository.saveChannel({
    name: 'Other',
    provider: 'discord',
    enabled: true,
    config: {},
    secretId,
  });
  expect(
    await repository.enqueueDelivery(
      rule.id,
      { ...action, channelId: channel.id },
      {},
      message,
      key,
      now,
    ),
  ).toBe(true);
  expect(
    await repository.enqueueDelivery(
      rule.id,
      action,
      {},
      { ...message, body: 'Different' },
      [{ key: 'different-message', windowMs: 30_000 }],
      now,
    ),
  ).toBe(true);
  expect(await repository.deliveries()).toHaveLength(4);
  expect(await handle.db.selectFrom('jobs').selectAll().execute()).toHaveLength(4);
});

it('retains session deduplication after restart and after the general cooldown expires', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'toolbox-notification-dedupe-'));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  const filename = join(directory, 'toolbox.sqlite');
  const { handle, repository, rule, action } = await fixture(filename);
  const sessionKeys = [...key, { key: 'session-one', perAction: true }];
  expect(await repository.enqueueDelivery(rule.id, action, {}, message, sessionKeys, now)).toBe(
    true,
  );
  await handle.close();
  cleanup.pop();
  const reopened = await openDatabase(filename);
  cleanup.push(() => reopened.close());
  const again = new SqliteNotificationRepository(reopened.db);
  expect(
    await again.enqueueDelivery(
      rule.id,
      action,
      {},
      message,
      sessionKeys,
      new Date(now.getTime() + 60_000),
    ),
  ).toBe(false);
  expect(
    await again.enqueueDelivery(
      rule.id,
      action,
      {},
      message,
      [
        { key: 'other-message', windowMs: 30_000 },
        { key: 'session-two', perAction: true },
      ],
      now,
    ),
  ).toBe(true);
  expect(await again.deliveries()).toHaveLength(2);
});

it('rolls back the event claim if queueing the delivery fails', async () => {
  const { handle, repository, rule, action } = await fixture();
  handle.sqlite.exec(
    "CREATE TRIGGER reject_notification_job BEFORE INSERT ON jobs BEGIN SELECT RAISE(ABORT, 'test queue failure'); END",
  );
  await expect(repository.enqueueDelivery(rule.id, action, {}, message, key, now)).rejects.toThrow(
    'test queue failure',
  );
  expect(await repository.deliveries()).toHaveLength(0);
  expect(await handle.db.selectFrom('notification_dedupe_keys').selectAll().execute()).toHaveLength(
    0,
  );
  handle.sqlite.exec('DROP TRIGGER reject_notification_job');
  expect(await repository.enqueueDelivery(rule.id, action, {}, message, key, now)).toBe(true);
});
