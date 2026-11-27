import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  EncryptedSecretRepository,
  SqliteJobRepository,
  SqliteServerRepository,
  SqliteSmartListRepository,
  SqliteConversionRepository,
  SqliteNotificationRepository,
  SqliteUserProgressRepository,
  openDatabase,
} from './index.js';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('SQLite initialization and secrets', () => {
  it('initializes a fresh database and reads an encrypted secret', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'abs-toolbox-db-test-'));
    directories.push(directory);
    const handle = await openDatabase(join(directory, 'toolbox.sqlite'));
    expect(handle.sqlite.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(handle.sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
    const repository = new EncryptedSecretRepository(handle.db, Buffer.alloc(32, 7));
    const id = await repository.save('very-secret');
    expect(await repository.get(id)).toBe('very-secret');
    const row = handle.sqlite.prepare('SELECT ciphertext FROM secrets WHERE id = ?').get(id) as {
      ciphertext: Buffer;
    };
    expect(row.ciphertext.toString()).not.toContain('very-secret');
    await handle.close();
  });
});

describe('durable job leasing', () => {
  it('deduplicates active work and recovers an expired lease', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'abs-toolbox-job-test-'));
    directories.push(directory);
    const handle = await openDatabase(join(directory, 'jobs.sqlite'));
    try {
      const jobs = new SqliteJobRepository(handle.db);
      const first = await jobs.enqueue(
        'smart-list.reconcile',
        { smartListId: 'one' },
        { dedupeKey: 'smart-list-reconcile:one' },
      );
      const duplicate = await jobs.enqueue(
        'smart-list.reconcile',
        { smartListId: 'one' },
        { dedupeKey: 'smart-list-reconcile:one' },
      );
      expect(duplicate).toEqual({ id: first.id, created: false });
      const leased = await jobs.claimNext(new Date(), 1000);
      expect(leased?.id).toBe(first.id);
      expect(leased?.payload).toEqual({ smartListId: 'one' });
      expect(await jobs.claimNext(new Date(), 1000)).toBeNull();
      const recovered = await jobs.claimNext(new Date(Date.now() + 2000), 1000);
      expect(recovered?.id).toBe(first.id);
      expect(recovered?.attempt).toBe(2);
      await jobs.succeed(first.id);
      expect(await jobs.claimNext(new Date(Date.now() + 3000), 1000)).toBeNull();

      const delayed = await jobs.enqueue(
        'system.reconcile',
        { serverId: 'server' },
        {
          dedupeKey: 'system-reconcile:server',
          runAfter: new Date(Date.now() + 60_000),
        },
      );
      const expedited = await jobs.enqueue(
        'system.reconcile',
        { serverId: 'server' },
        { dedupeKey: 'system-reconcile:server', expediteExisting: true },
      );
      expect(expedited).toEqual({ id: delayed.id, created: false });
      expect((await jobs.claimNext(new Date(Date.now() + 100), 1000))?.id).toBe(delayed.id);
    } finally {
      await handle.close();
    }
  });
});

describe('Smart List repository', () => {
  it('validates stored JSON and maintains the membership snapshot', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'abs-toolbox-smart-test-'));
    directories.push(directory);
    const handle = await openDatabase(join(directory, 'smart.sqlite'));
    try {
      const secretId = await new EncryptedSecretRepository(handle.db, Buffer.alloc(32, 8)).save(
        'token',
      );
      const server = await new SqliteServerRepository(handle.db).create({
        name: 'Test',
        url: 'http://abs.test',
        adminSecretId: secretId,
        adminAbsUserId: 'admin',
      });
      const repository = new SqliteSmartListRepository(handle.db);
      const list = await repository.create({
        serverId: server.id,
        name: 'Fantasy',
        target: { kind: 'collection', libraryId: 'library' },
        rule: {
          type: 'predicate',
          predicate: { field: 'genre', operator: 'is', value: 'Fantasy' },
        },
        order: { field: 'title', direction: 'asc' },
        enabled: true,
      });
      expect((await repository.get(list.id))?.rule).toEqual(list.rule);
      await repository.saveMembership(list.id, new Set(['one', 'two']));
      await repository.saveMembership(list.id, new Set(['two']));
      expect(await repository.getMembership(list.id)).toEqual(new Set(['two']));
      expect(
        (await repository.findEnabledForLibrary(server.id, 'library')).map((value) => value.id),
      ).toEqual([list.id]);
    } finally {
      await handle.close();
    }
  });
});

describe('conversion capacity', () => {
  it('reserves only the configured number of concurrent encoding slots', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'abs-toolbox-conversion-test-'));
    directories.push(directory);
    const handle = await openDatabase(join(directory, 'conversion.sqlite'));

    try {
      const secretId = await new EncryptedSecretRepository(handle.db, Buffer.alloc(32, 9)).save(
        'token',
      );
      const server = await new SqliteServerRepository(handle.db).create({
        name: 'Test',
        url: 'http://abs.test',
        adminSecretId: secretId,
        adminAbsUserId: 'admin',
      });
      const conversions = new SqliteConversionRepository(handle.db);
      const profile = await conversions.saveProfile({
        name: 'AAC 64k',
        codec: 'aac',
        bitrateKbps: 64,
        channels: 2,
        embedMetadata: false,
      });
      const policy = await conversions.savePolicy({
        name: 'Library',
        serverId: server.id,
        libraryId: 'library',
        enabled: true,
        maxParallel: 1,
        startDelaySeconds: 0,
        dryRun: false,
      });
      const source = { codec: 'mp3', bitrateKbps: 128, channels: 2 };
      const first = await conversions.createRun({
        serverId: server.id,
        libraryItemId: 'one',
        itemTitle: 'One',
        policyId: policy.id,
        profileId: profile.id,
        source,
        status: 'queued',
      });
      const second = await conversions.createRun({
        serverId: server.id,
        libraryItemId: 'two',
        itemTitle: 'Two',
        policyId: policy.id,
        profileId: profile.id,
        source,
        status: 'queued',
      });

      expect(await conversions.tryStartRun(first.id, policy.id, 1)).toBe(true);
      expect(await conversions.tryStartRun(second.id, policy.id, 1)).toBe(false);
      await conversions.updateRun(first.id, 'succeeded');
      expect(await conversions.tryStartRun(second.id, policy.id, 1)).toBe(true);
    } finally {
      await handle.close();
    }
  });
});

describe('conversion profile management', () => {
  it('updates reusable rule inputs and policy state without changing their IDs', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'abs-toolbox-profiles-test-'));
    directories.push(directory);
    const handle = await openDatabase(join(directory, 'profiles.sqlite'));

    try {
      const secretId = await new EncryptedSecretRepository(handle.db, Buffer.alloc(32, 10)).save(
        'token',
      );
      const server = await new SqliteServerRepository(handle.db).create({
        name: 'Test',
        url: 'http://abs.test',
        adminSecretId: secretId,
        adminAbsUserId: 'admin',
      });
      const conversions = new SqliteConversionRepository(handle.db);
      const source = await conversions.saveInputProfile({
        name: 'MP3 stereo',
        condition: { codecs: ['mp3'], minBitrateKbps: 96, maxBitrateKbps: 320, channels: 2 },
      });
      const output = await conversions.saveProfile({
        name: 'AAC 64k',
        codec: 'aac',
        bitrateKbps: 64,
        channels: 2,
        embedMetadata: false,
      });
      const policy = await conversions.savePolicy({
        name: 'Audiobooks',
        serverId: server.id,
        libraryId: 'library',
        enabled: true,
        maxParallel: 2,
        startDelaySeconds: 30,
        dryRun: false,
      });
      const firstRule = await conversions.saveRule({
        policyId: policy.id,
        position: 0,
        enabled: true,
        condition: source.condition,
        inputProfileId: source.id,
        profileId: output.id,
      });

      const updatedSource = await conversions.updateInputProfile(source.id, {
        name: 'High bitrate MP3',
        condition: { ...source.condition, minBitrateKbps: 128 },
      });
      const updatedOutput = await conversions.updateProfile(output.id, {
        ...output,
        name: 'Opus 48k',
        codec: 'opus',
        bitrateKbps: 48,
      });
      const updatedPolicy = await conversions.updatePolicy(policy.id, {
        ...policy,
        enabled: false,
      });

      expect(updatedSource?.id).toBe(source.id);
      expect(updatedOutput?.id).toBe(output.id);
      expect(updatedPolicy?.id).toBe(policy.id);
      expect((await conversions.rules(policy.id))[0]?.condition.minBitrateKbps).toBe(128);
      expect((await conversions.profiles())[0]?.codec).toBe('opus');
      expect((await conversions.policies())[0]?.enabled).toBe(false);
      expect(await conversions.updateInputProfile('missing', source)).toBeNull();

      const secondRule = await conversions.saveRule({
        policyId: policy.id,
        position: 1,
        enabled: true,
        condition: source.condition,
        inputProfileId: source.id,
        profileId: output.id,
      });
      expect((await conversions.moveRule(secondRule.id, 'up'))?.map((rule) => rule.id)).toEqual([
        secondRule.id,
        firstRule.id,
      ]);
      expect((await conversions.setRuleEnabled(secondRule.id, false))?.enabled).toBe(false);
      expect(await conversions.deleteRule(secondRule.id)).toBe(true);

      const thirdRule = await conversions.saveRule({
        policyId: policy.id,
        position: 1,
        enabled: true,
        condition: source.condition,
        inputProfileId: source.id,
        profileId: output.id,
      });
      expect((await conversions.rules(policy.id)).map((rule) => rule.id)).toEqual([
        firstRule.id,
        thirdRule.id,
      ]);
      const otherInput = await conversions.saveInputProfile({
        name: 'All except Opus',
        condition: {
          codecs: [],
          excludedCodecs: ['opus'],
          minBitrateKbps: null,
          maxBitrateKbps: null,
          channels: null,
        },
      });
      const batch = await conversions.saveRules(policy.id, [source.id, otherInput.id], output.id);
      expect(batch.map((rule) => rule.inputProfileId)).toEqual([source.id, otherInput.id]);
      expect(batch.map((rule) => rule.position)).toEqual([3, 4]);
      expect(batch[1]?.condition.excludedCodecs).toEqual(['opus']);
      await expect(
        conversions.saveRules(policy.id, [source.id, 'missing'], output.id),
      ).rejects.toThrow('Input profile not found');
      expect(await conversions.rules(policy.id)).toHaveLength(4);
      await expect(conversions.deleteInputProfile(source.id)).rejects.toThrow('used by rules');
      await expect(conversions.deleteProfile(output.id)).rejects.toThrow('used by rules');
      const run = await conversions.createRun({
        serverId: server.id,
        libraryItemId: 'book',
        itemTitle: 'Dune',
        policyId: policy.id,
        profileId: output.id,
        source: { codec: 'mp3', bitrateKbps: 128, channels: 2 },
        status: 'queued',
      });
      expect(await conversions.deleteRun(run.id)).toBe(true);
      expect(await conversions.tryStartRun(run.id, policy.id, 2)).toBe(false);
      const active = await conversions.createRun({
        serverId: server.id,
        libraryItemId: 'active',
        itemTitle: 'Dune',
        policyId: policy.id,
        profileId: output.id,
        source: { codec: 'mp3', bitrateKbps: 128, channels: 2 },
        status: 'encoding',
      });
      await expect(conversions.deleteRun(active.id)).rejects.toThrow('running');
      await expect(conversions.deletePolicy(policy.id)).rejects.toThrow('running');
      expect(await conversions.rules(policy.id)).toHaveLength(4);
      await conversions.updateRun(active.id, 'succeeded');
      expect(await conversions.deletePolicy(policy.id)).toBe(true);
      expect(await conversions.rules(policy.id)).toHaveLength(0);
      expect(await conversions.runs()).toHaveLength(0);
      expect(await conversions.deleteInputProfile(source.id)).toBe(true);
      expect(await conversions.deleteProfile(output.id)).toBe(true);
      expect(await conversions.deletePolicy('missing')).toBe(false);
    } finally {
      await handle.close();
    }
  });
});

async function notificationServer(handle: Awaited<ReturnType<typeof openDatabase>>) {
  const adminSecretId = await new EncryptedSecretRepository(handle.db, Buffer.alloc(32, 11)).save(
    'token',
  );
  return new SqliteServerRepository(handle.db).create({
    name: 'Home',
    url: 'https://abs.test',
    adminSecretId,
    adminAbsUserId: 'admin',
  });
}

describe('notification rule management', () => {
  it('updates a rule and its primary action atomically', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'abs-toolbox-notification-edit-test-'));
    directories.push(directory);
    const handle = await openDatabase(join(directory, 'notifications.sqlite'));

    try {
      const notifications = new SqliteNotificationRepository(handle.db);
      const server = await notificationServer(handle);
      const firstChannel = await notifications.saveChannel({
        name: 'Family',
        provider: 'ntfy',
        config: { baseUrl: 'https://ntfy.example', topic: 'family' },
        secretId: null,
        enabled: true,
      });
      const secondChannel = await notifications.saveChannel({
        name: 'Personal',
        provider: 'ntfy',
        config: { baseUrl: 'https://ntfy.example', topic: 'personal' },
        secretId: null,
        enabled: true,
      });
      const template = await notifications.saveTemplate({
        eventType: 'abs.user.media.finished',
        name: 'Finished',
        title: 'Finished',
        body: '{{ media.title }}',
      });
      const created = await notifications.createAutomation({
        name: 'Books',
        eventType: 'abs.user.media.finished',
        serverId: server.id,
        enabled: true,
        condition: {
          type: 'predicate',
          predicate: { field: 'userId', operator: 'is', value: 'alice' },
        },
        channelId: firstChannel.id,
        templateId: template.id,
      });
      const updated = await notifications.updateAutomation(created.id, {
        name: 'Alice finished a book',
        eventType: 'abs.user.media.finished',
        serverId: server.id,
        enabled: false,
        condition: {
          type: 'group',
          operator: 'and',
          children: [
            {
              type: 'predicate',
              predicate: { field: 'userId', operator: 'is', value: 'alice' },
            },
            {
              type: 'predicate',
              predicate: { field: 'libraryId', operator: 'is', value: 'library' },
            },
          ],
        },
        channelId: secondChannel.id,
        templateId: template.id,
      });

      expect(updated).toMatchObject({ name: 'Alice finished a book', enabled: false });
      expect((await notifications.actions(created.id))[0]?.channelId).toBe(secondChannel.id);

      await expect(
        notifications.updateAutomation(created.id, {
          ...updated!,
          name: 'Should roll back',
          channelId: 'missing-channel',
          templateId: template.id,
        }),
      ).rejects.toThrow();
      expect((await notifications.rules())[0]?.name).toBe('Alice finished a book');
    } finally {
      await handle.close();
    }
  });

  it('disables a rule without deleting its conditions or actions', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'abs-toolbox-notification-test-'));
    directories.push(directory);
    const handle = await openDatabase(join(directory, 'notifications.sqlite'));

    try {
      const notifications = new SqliteNotificationRepository(handle.db);
      const server = await notificationServer(handle);
      const rule = await notifications.saveRule({
        name: 'Book finished',
        eventType: 'abs.user.media.finished',
        serverId: server.id,
        enabled: true,
        condition: {
          type: 'predicate',
          predicate: { field: 'userId', operator: 'is', value: 'alice' },
        },
      });

      expect(await notifications.setRuleEnabled(rule.id, false)).toMatchObject({
        id: rule.id,
        enabled: false,
        condition: rule.condition,
      });
      expect(await notifications.setRuleEnabled('missing', false)).toBeNull();
    } finally {
      await handle.close();
    }
  });
});

describe('user progress baseline', () => {
  it('does not rewind a newer private event during reconnect', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'abs-toolbox-progress-test-'));
    directories.push(directory);
    const handle = await openDatabase(join(directory, 'progress.sqlite'));

    try {
      const progress = new SqliteUserProgressRepository(handle.db);
      const record = {
        itemId: 'book',
        episodeId: null,
        progress: 1,
        currentTime: null,
        duration: null,
        isFinished: true,
        sourceUpdatedAt: '2026-09-26T12:00:01.000Z',
      };

      await progress.update('server', 'alice', record);
      expect(
        await progress.update('server', 'alice', {
          ...record,
          progress: 0.25,
          isFinished: false,
          sourceUpdatedAt: '2026-09-26T12:00:00.000Z',
        }),
      ).toBe(false);
      await progress.baseline('server', 'alice', [
        {
          ...record,
          progress: 0.5,
          isFinished: false,
          sourceUpdatedAt: '2026-09-26T12:00:00.000Z',
        },
      ]);

      const row = handle.sqlite
        .prepare(
          'SELECT is_finished, progress FROM abs_user_media_state WHERE server_id = ? AND user_id = ?',
        )
        .get('server', 'alice') as { is_finished: number; progress: number };
      expect(row).toEqual({ is_finished: 1, progress: 1 });
    } finally {
      await handle.close();
    }
  });
});

it('deletes notification objects with reference and pending delivery feedback', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'abs-toolbox-deletion-test-'));
  directories.push(directory);
  const handle = await openDatabase(join(directory, 'toolbox.sqlite'));
  try {
    const repo = new SqliteNotificationRepository(handle.db);
    const server = await notificationServer(handle);
    const channel = await repo.saveChannel({
      name: 'Family',
      provider: 'ntfy',
      config: { baseUrl: 'https://ntfy.sh', topic: 'family' },
      enabled: true,
      secretId: null,
    });
    const template = await repo.saveTemplate({
      eventType: 'abs.user.media.finished',
      name: 'Finished',
      title: 'Finished',
      body: 'Book',
    });
    const rule = await repo.saveRule({
      name: 'Finished',
      eventType: 'abs.user.media.finished',
      serverId: server.id,
      enabled: true,
      condition: {
        type: 'group',
        operator: 'and',
        children: [],
      },
    });
    await repo.saveAction({
      ruleId: rule.id,
      channelId: channel.id,
      templateId: template.id,
      position: 0,
    });
    await expect(repo.deleteChannel(channel.id)).rejects.toThrow('used by a notification rule');
    await expect(repo.deleteTemplate(template.id)).rejects.toThrow('used by a notification rule');
    const delivery = await repo.createDelivery(rule.id, channel.id, 'event');
    await expect(repo.deleteRule(rule.id)).rejects.toThrow('pending deliveries');
    expect(await repo.beginDelivery(delivery)).toBe(true);
    await expect(repo.deleteRule(rule.id)).rejects.toThrow('pending deliveries');
    await repo.updateDelivery(delivery, 'sent', 1, 200, null);
    expect(await repo.beginDelivery(delivery)).toBe(false);
    expect(await repo.deleteRule(rule.id)).toBe(true);
    expect(await repo.actions(rule.id)).toEqual([]);
    expect(await repo.hasDelivery(delivery)).toBe(false);
    expect(await repo.deleteTemplate(template.id)).toBe(true);
    expect(await repo.deleteChannel(channel.id)).toBe(true);
    expect(await repo.deleteRule(rule.id)).toBe(false);
  } finally {
    await handle.close();
  }
});
