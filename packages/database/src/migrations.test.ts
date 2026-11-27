import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openDatabase, SqliteConversionRepository } from './index.js';

it('installs the initial schema with manual scan defaults and disabled RSS proxy', async () => {
  const handle = await openDatabase(':memory:');
  try {
    expect(handle.sqlite.prepare('SELECT name FROM kysely_migration').all()).toEqual([
      { name: '0001_initial_schema' },
      { name: '0002_notification_deduplication' },
    ]);
    for (const table of ['smart_lists', 'library_watchers']) {
      expect(
        handle.sqlite
          .prepare(`SELECT dflt_value FROM pragma_table_info('${table}') WHERE name = 'scan_mode'`)
          .get(),
      ).toEqual({ dflt_value: "'manual'" });
    }
    expect(await new SqliteConversionRepository(handle.db).scanSettings()).toEqual({
      scanMode: 'manual',
      scanIntervalMinutes: 60,
    });
    expect(handle.sqlite.prepare('SELECT enabled FROM rss_proxy_settings').get()).toEqual({
      enabled: 0,
    });
    expect(handle.sqlite.pragma('foreign_key_check')).toEqual([]);
    expect(handle.sqlite.pragma('integrity_check', { simple: true })).toBe('ok');
  } finally {
    await handle.close();
  }
});

it('requires notification templates and rules to have their event and server scopes', async () => {
  const handle = await openDatabase(':memory:');
  try {
    expect(() =>
      handle.sqlite
        .prepare(
          'INSERT INTO notification_templates (id,name,title_liquid,body_liquid,created_at,updated_at) VALUES (?,?,?,?,?,?)',
        )
        .run('template', 'Template', 'Title', 'Body', 'now', 'now'),
    ).toThrow('NOT NULL constraint failed: notification_templates.event_type');
    expect(() =>
      handle.sqlite
        .prepare(
          'INSERT INTO automation_rules (id,name,event_type,condition_json,enabled,created_at,updated_at) VALUES (?,?,?,?,?,?,?)',
        )
        .run('rule', 'Rule', 'abs.library.item.added', '{}', 1, 'now', 'now'),
    ).toThrow('NOT NULL constraint failed: automation_rules.server_id');
    expect(() =>
      handle.sqlite
        .prepare(
          'INSERT INTO automation_rules (id,name,event_type,condition_json,enabled,created_at,updated_at,server_id) VALUES (?,?,?,?,?,?,?,?)',
        )
        .run('rule', 'Rule', 'abs.library.item.added', '{}', 1, 'now', 'now', 'missing'),
    ).toThrow('FOREIGN KEY constraint failed');
  } finally {
    await handle.close();
  }
});

it('retains repeated move archives and saved settings when reopening a database', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'abs-toolbox-initial-schema-'));
  const filename = join(directory, 'toolbox.sqlite');
  let handle;
  try {
    handle = await openDatabase(filename);
    handle.sqlite.exec(`INSERT INTO secrets VALUES ('secret',X'00',X'00',X'00','now');
      INSERT INTO abs_servers (id,name,url,admin_secret_id,created_at,updated_at) VALUES ('server','Home','https://abs.test','secret','now','now');
      INSERT INTO library_watchers (id,server_id,library_id,library_name,enabled,transfer_user_data,created_at) VALUES ('watcher','server','library','Books',0,0,'created');
      UPDATE rss_proxy_settings SET enabled = 1;`);
    const insert = handle.sqlite.prepare(
      `INSERT INTO library_watch_moves (id,watcher_id,source_id,target_id,title,status,users_json,created_at,updated_at,source_library_id,target_library_id,source_library_name,target_library_name,target_presence_at) VALUES (?,'watcher','source','target','Book','completed',?,'created','updated','library','other','Books','Other',?)`,
    );
    insert.run('first', '[{"archive":"first"}]', null);
    insert.run('return', '[{"archive":"return"}]', 'restored');
    const archives = handle.sqlite.prepare('SELECT * FROM library_watch_moves ORDER BY id').all();
    await handle.close();
    handle = undefined;
    handle = await openDatabase(filename);
    expect(handle.sqlite.prepare('SELECT * FROM library_watch_moves ORDER BY id').all()).toEqual(
      archives,
    );
    expect(handle.sqlite.prepare('SELECT enabled FROM rss_proxy_settings').get()).toEqual({
      enabled: 1,
    });
    expect(handle.sqlite.prepare('SELECT scan_mode FROM library_watchers').get()).toEqual({
      scan_mode: 'manual',
    });
    expect(handle.sqlite.prepare('SELECT name FROM kysely_migration').all()).toEqual([
      { name: '0001_initial_schema' },
      { name: '0002_notification_deduplication' },
    ]);
    expect(handle.sqlite.pragma('foreign_key_check')).toEqual([]);
    handle.sqlite.exec("DELETE FROM library_watchers WHERE id = 'watcher'");
    expect(
      handle.sqlite.prepare('SELECT COUNT(*) AS count FROM library_watch_moves').get(),
    ).toEqual({ count: 0 });
  } finally {
    await handle?.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it('upgrades an existing database without changing stored server data', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'toolbox-dedupe-upgrade-'));
  const filename = join(directory, 'toolbox.sqlite');
  let handle;
  try {
    handle = await openDatabase(filename);
    handle.sqlite.exec(
      "DROP TABLE notification_dedupe_keys; DELETE FROM kysely_migration WHERE name = '0002_notification_deduplication'; INSERT INTO secrets VALUES ('secret',X'00',X'00',X'00','now'); INSERT INTO abs_servers (id,name,url,admin_secret_id,created_at,updated_at) VALUES ('server','Existing ABS','https://abs.test','secret','now','now');",
    );
    const before = handle.sqlite.prepare('SELECT * FROM abs_servers').all();
    await handle.close();
    handle = await openDatabase(filename);
    expect(handle.sqlite.prepare('SELECT * FROM abs_servers').all()).toEqual(before);
    expect(handle.sqlite.prepare('SELECT * FROM notification_dedupe_keys').all()).toEqual([]);
    expect(handle.sqlite.pragma('foreign_key_check')).toEqual([]);
  } finally {
    await handle?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
