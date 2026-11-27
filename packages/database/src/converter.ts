import { scanSettingsSchema, type ScanSchedule } from '@abs-toolbox/contracts/api';
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { DB } from './db.generated.js';
import {
  audioSourceSchema,
  conversionConditionSchema,
  conversionProfileSchema,
} from '@abs-toolbox/automation/converter';
import type {
  AudioSource,
  ConversionInputProfile,
  ConversionProfile,
  ConversionPolicy,
  ConversionRule,
  ConversionRun,
} from '@abs-toolbox/automation/converter';

export class SqliteConversionRepository {
  constructor(private readonly db: Kysely<DB>) {}

  async scanSettings(): Promise<ScanSchedule> {
    const row = await this.db
      .selectFrom('app_settings')
      .select('value_json')
      .where('key', '=', 'conversion-scan-settings')
      .executeTakeFirst();
    return scanSettingsSchema.parse(row ? (JSON.parse(row.value_json) as unknown) : {});
  }

  async saveScanSettings(input: ScanSchedule): Promise<ScanSchedule> {
    const value = scanSettingsSchema.parse(input);
    await this.db
      .insertInto('app_settings')
      .values({
        key: 'conversion-scan-settings',
        value_json: JSON.stringify(value),
        updated_at: new Date().toISOString(),
      })
      .onConflict((conflict) =>
        conflict
          .column('key')
          .doUpdateSet({ value_json: JSON.stringify(value), updated_at: new Date().toISOString() }),
      )
      .execute();
    return value;
  }

  async inputProfiles(): Promise<ConversionInputProfile[]> {
    const rows = await this.db
      .selectFrom('conversion_input_profiles')
      .selectAll()
      .orderBy('name')
      .execute();
    return rows.map((row) => ({
      id: row.id ?? '',
      name: row.name,
      condition: conversionConditionSchema.parse(JSON.parse(row.condition_json) as unknown),
    }));
  }

  async saveInputProfile(
    input: Omit<ConversionInputProfile, 'id'>,
  ): Promise<ConversionInputProfile> {
    const profile = {
      id: randomUUID(),
      name: input.name,
      condition: conversionConditionSchema.parse(input.condition),
    };
    const now = new Date().toISOString();

    await this.db
      .insertInto('conversion_input_profiles')
      .values({
        id: profile.id,
        name: profile.name,
        condition_json: JSON.stringify(profile.condition),
        created_at: now,
        updated_at: now,
      })
      .execute();

    return profile;
  }

  async updateInputProfile(
    id: string,
    input: Omit<ConversionInputProfile, 'id'>,
  ): Promise<ConversionInputProfile | null> {
    const condition = conversionConditionSchema.parse(input.condition);
    const result = await this.db
      .updateTable('conversion_input_profiles')
      .set({
        name: input.name,
        condition_json: JSON.stringify(condition),
        updated_at: new Date().toISOString(),
      })
      .where('id', '=', id)
      .executeTakeFirst();

    return Number(result.numUpdatedRows) > 0 ? { id, name: input.name, condition } : null;
  }

  async profiles(): Promise<ConversionProfile[]> {
    const rows = await this.db
      .selectFrom('conversion_profiles')
      .selectAll()
      .orderBy('name')
      .execute();
    return rows.map((row) =>
      conversionProfileSchema.parse({
        id: row.id,
        name: row.name,
        codec: row.codec,
        bitrateKbps: row.bitrate,
        channels: row.channels,
        embedMetadata: row.embed_metadata === 1,
        rssEncoding: row.rss_encoding_json
          ? (JSON.parse(row.rss_encoding_json) as unknown)
          : undefined,
      }),
    );
  }

  async saveProfile(input: Omit<ConversionProfile, 'id'>): Promise<ConversionProfile> {
    const profile = conversionProfileSchema.parse({ ...input, id: randomUUID() });
    const now = new Date().toISOString();
    await this.db
      .insertInto('conversion_profiles')
      .values({
        id: profile.id,
        name: profile.name,
        codec: profile.codec,
        bitrate: profile.bitrateKbps,
        channels: profile.channels,
        embed_metadata: profile.embedMetadata ? 1 : 0,
        rss_encoding_json: profile.rssEncoding ? JSON.stringify(profile.rssEncoding) : null,
        created_at: now,
        updated_at: now,
      })
      .execute();
    return profile;
  }

  async updateProfile(
    id: string,
    input: Omit<ConversionProfile, 'id'>,
  ): Promise<ConversionProfile | null> {
    const profile = conversionProfileSchema.parse({ ...input, id });
    const result = await this.db
      .updateTable('conversion_profiles')
      .set({
        name: profile.name,
        codec: profile.codec,
        bitrate: profile.bitrateKbps,
        channels: profile.channels,
        embed_metadata: profile.embedMetadata ? 1 : 0,
        rss_encoding_json: profile.rssEncoding ? JSON.stringify(profile.rssEncoding) : null,
        updated_at: new Date().toISOString(),
      })
      .where('id', '=', id)
      .executeTakeFirst();

    return Number(result.numUpdatedRows) > 0 ? profile : null;
  }

  async policies(serverId?: string, libraryId?: string): Promise<ConversionPolicy[]> {
    let query = this.db.selectFrom('conversion_policies').selectAll();
    if (serverId) {
      query = query.where((eb) =>
        eb.or([eb('server_id', 'is', null), eb('server_id', '=', serverId)]),
      );
    }
    if (libraryId) {
      query = query.where((eb) =>
        eb.or([eb('library_id', 'is', null), eb('library_id', '=', libraryId)]),
      );
    }
    const rows = await query.orderBy('name').execute();
    return rows.map((row) => ({
      id: row.id ?? '',
      name: row.name,
      serverId: row.server_id,
      libraryId: row.library_id,
      enabled: row.enabled === 1,
      maxParallel: row.max_parallel,
      startDelaySeconds: row.start_delay_seconds,
      dryRun: row.dry_run === 1,
    }));
  }

  async savePolicy(input: Omit<ConversionPolicy, 'id'>): Promise<ConversionPolicy> {
    const policy = { ...input, id: randomUUID() };
    const now = new Date().toISOString();
    await this.db
      .insertInto('conversion_policies')
      .values({
        id: policy.id,
        name: policy.name,
        server_id: policy.serverId,
        library_id: policy.libraryId,
        enabled: policy.enabled ? 1 : 0,
        max_parallel: policy.maxParallel,
        start_delay_seconds: policy.startDelaySeconds,
        dry_run: policy.dryRun ? 1 : 0,
        created_at: now,
        updated_at: now,
      })
      .execute();
    return policy;
  }

  async updatePolicy(
    id: string,
    input: Omit<ConversionPolicy, 'id'>,
  ): Promise<ConversionPolicy | null> {
    const result = await this.db
      .updateTable('conversion_policies')
      .set({
        name: input.name,
        server_id: input.serverId,
        library_id: input.libraryId,
        enabled: input.enabled ? 1 : 0,
        max_parallel: input.maxParallel,
        start_delay_seconds: input.startDelaySeconds,
        dry_run: input.dryRun ? 1 : 0,
        updated_at: new Date().toISOString(),
      })
      .where('id', '=', id)
      .executeTakeFirst();

    return Number(result.numUpdatedRows) > 0 ? { ...input, id } : null;
  }

  async rules(policyId: string): Promise<ConversionRule[]> {
    const rows = await this.db
      .selectFrom('conversion_rules')
      .selectAll()
      .where('policy_id', '=', policyId)
      .orderBy('position')
      .execute();
    const inputProfiles = new Map(
      (await this.inputProfiles()).map((profile) => [profile.id, profile]),
    );

    return rows.map((row) => {
      const profile = row.input_profile_id ? inputProfiles.get(row.input_profile_id) : null;
      if (row.input_profile_id && !profile) {
        throw new Error(`Input profile ${row.input_profile_id} is missing`);
      }

      return {
        id: row.id ?? '',
        policyId: row.policy_id,
        position: row.position,
        enabled: row.enabled === 1,
        condition:
          profile?.condition ??
          conversionConditionSchema.parse(JSON.parse(row.condition_json) as unknown),
        profileId: row.profile_id,
        inputProfileId: row.input_profile_id,
      };
    });
  }

  async saveRules(
    policyId: string,
    inputProfileIds: string[],
    profileId: string,
  ): Promise<ConversionRule[]> {
    if (!inputProfileIds.length || new Set(inputProfileIds).size !== inputProfileIds.length) {
      throw new Error('Choose one or more distinct input profiles');
    }

    return this.db.transaction().execute(async (transaction) => {
      const repository = new SqliteConversionRepository(transaction);
      const inputs = new Map(
        (await repository.inputProfiles()).map((profile) => [profile.id, profile]),
      );
      const rules: ConversionRule[] = [];

      for (const inputProfileId of inputProfileIds) {
        const input = inputs.get(inputProfileId);
        if (!input) throw new Error('Input profile not found');
        rules.push(
          await repository.saveRule({
            policyId,
            inputProfileId,
            profileId,
            condition: input.condition,
            position: 0,
            enabled: true,
          }),
        );
      }

      return rules;
    });
  }

  async saveRule(input: Omit<ConversionRule, 'id'>): Promise<ConversionRule> {
    const inputProfile = input.inputProfileId
      ? (await this.inputProfiles()).find((profile) => profile.id === input.inputProfileId)
      : null;
    if (input.inputProfileId && !inputProfile) {
      throw new Error('Input profile not found');
    }

    const last = await this.db
      .selectFrom('conversion_rules')
      .select('position')
      .where('policy_id', '=', input.policyId)
      .orderBy('position', 'desc')
      .executeTakeFirst();

    const rule = {
      ...input,
      id: randomUUID(),
      position: (last?.position ?? -1) + 1,
      condition: inputProfile?.condition ?? conversionConditionSchema.parse(input.condition),
    };

    await this.db
      .insertInto('conversion_rules')
      .values({
        id: rule.id,
        policy_id: rule.policyId,
        position: rule.position,
        enabled: rule.enabled ? 1 : 0,
        condition_json: JSON.stringify(rule.condition),
        input_profile_id: rule.inputProfileId,
        profile_id: rule.profileId,
      })
      .execute();

    return rule;
  }

  async setRuleEnabled(id: string, enabled: boolean): Promise<ConversionRule | null> {
    const rule = await this.db
      .selectFrom('conversion_rules')
      .select('policy_id')
      .where('id', '=', id)
      .executeTakeFirst();

    if (!rule) {
      return null;
    }

    await this.db
      .updateTable('conversion_rules')
      .set({ enabled: enabled ? 1 : 0 })
      .where('id', '=', id)
      .execute();

    return (await this.rules(rule.policy_id)).find((candidate) => candidate.id === id) ?? null;
  }

  async moveRule(id: string, direction: 'up' | 'down'): Promise<ConversionRule[] | null> {
    const rule = await this.db
      .selectFrom('conversion_rules')
      .select(['id', 'policy_id'])
      .where('id', '=', id)
      .executeTakeFirst();

    if (!rule) {
      return null;
    }

    await this.db.transaction().execute(async (transaction) => {
      const rows = await transaction
        .selectFrom('conversion_rules')
        .select(['id', 'position'])
        .where('policy_id', '=', rule.policy_id)
        .orderBy('position')
        .execute();
      const index = rows.findIndex((candidate) => candidate.id === id);
      const current = rows[index];
      const adjacent = rows[index + (direction === 'up' ? -1 : 1)];

      if (!current || !adjacent) {
        return;
      }

      const sparePosition = Math.max(...rows.map((candidate) => candidate.position)) + 1;

      await transaction
        .updateTable('conversion_rules')
        .set({ position: sparePosition })
        .where('id', '=', current.id)
        .execute();
      await transaction
        .updateTable('conversion_rules')
        .set({ position: current.position })
        .where('id', '=', adjacent.id)
        .execute();
      await transaction
        .updateTable('conversion_rules')
        .set({ position: adjacent.position })
        .where('id', '=', current.id)
        .execute();
    });

    return this.rules(rule.policy_id);
  }

  async deleteInputProfile(id: string): Promise<boolean> {
    return this.db.transaction().execute(async (transaction) => {
      const reference = await transaction
        .selectFrom('conversion_rules')
        .select('id')
        .where('input_profile_id', '=', id)
        .executeTakeFirst();
      if (reference)
        throw new Error('This input profile is used by rules. Remove those rules first.');
      const result = await transaction
        .deleteFrom('conversion_input_profiles')
        .where('id', '=', id)
        .executeTakeFirst();
      return Number(result.numDeletedRows) > 0;
    });
  }

  async deleteProfile(id: string): Promise<boolean> {
    return this.db.transaction().execute(async (transaction) => {
      const reference = await transaction
        .selectFrom('conversion_rules')
        .select('id')
        .where('profile_id', '=', id)
        .executeTakeFirst();
      if (reference)
        throw new Error('This output profile is used by rules. Remove those rules first.');
      const active = await transaction
        .selectFrom('conversion_runs')
        .select('id')
        .where('profile_id', '=', id)
        .where('status', 'in', ['encoding', 'embedding'])
        .executeTakeFirst();
      if (active) throw new Error('This profile has a running conversion. Wait for it to finish.');
      await transaction.deleteFrom('conversion_runs').where('profile_id', '=', id).execute();
      const result = await transaction
        .deleteFrom('conversion_profiles')
        .where('id', '=', id)
        .executeTakeFirst();
      return Number(result.numDeletedRows) > 0;
    });
  }

  async deletePolicy(id: string): Promise<boolean> {
    return this.db.transaction().execute(async (transaction) => {
      const active = await transaction
        .selectFrom('conversion_runs')
        .select('id')
        .where('policy_id', '=', id)
        .where('status', 'in', ['encoding', 'embedding'])
        .executeTakeFirst();
      if (active) throw new Error('This policy has a running conversion. Wait for it to finish.');
      await transaction.deleteFrom('conversion_runs').where('policy_id', '=', id).execute();
      const result = await transaction
        .deleteFrom('conversion_policies')
        .where('id', '=', id)
        .executeTakeFirst();
      return Number(result.numDeletedRows) > 0;
    });
  }

  async deleteRun(id: string): Promise<boolean> {
    return this.db.transaction().execute(async (transaction) => {
      const run = await transaction
        .selectFrom('conversion_runs')
        .select('status')
        .where('id', '=', id)
        .executeTakeFirst();
      if (!run) return false;
      if (run.status === 'encoding' || run.status === 'embedding')
        throw new Error('This conversion is running. Wait for it to finish before deleting it.');
      const result = await transaction
        .deleteFrom('conversion_runs')
        .where('id', '=', id)
        .executeTakeFirst();
      return Number(result.numDeletedRows) > 0;
    });
  }

  async deleteRule(id: string): Promise<boolean> {
    const result = await this.db
      .deleteFrom('conversion_rules')
      .where('id', '=', id)
      .executeTakeFirst();

    return Number(result.numDeletedRows) > 0;
  }

  async hasSucceeded(
    serverId: string,
    itemId: string,
    policyId: string,
    profileId: string,
  ): Promise<boolean> {
    const row = await this.db
      .selectFrom('conversion_runs')
      .select('id')
      .where('server_id', '=', serverId)
      .where('library_item_id', '=', itemId)
      .where('policy_id', '=', policyId)
      .where('profile_id', '=', profileId)
      .where('status', '=', 'succeeded')
      .executeTakeFirst();
    return !!row;
  }

  async activeRun(serverId: string, itemId: string, status: string): Promise<ConversionRun | null> {
    const row = await this.db
      .selectFrom('conversion_runs')
      .selectAll()
      .where('server_id', '=', serverId)
      .where('library_item_id', '=', itemId)
      .where('status', '=', status)
      .orderBy('started_at', 'desc')
      .executeTakeFirst();
    if (!row) {
      return null;
    }
    return {
      id: row.id ?? '',
      serverId: row.server_id,
      libraryItemId: row.library_item_id,
      itemTitle: row.item_title ?? 'Untitled audiobook',
      policyId: row.policy_id,
      profileId: row.profile_id,
      status: row.status,
      source: audioSourceSchema.parse(JSON.parse(row.source_json) as unknown),
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      error: row.error,
    };
  }

  async hasActiveRun(serverId: string, itemId: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('conversion_runs')
      .select('id')
      .where('server_id', '=', serverId)
      .where('library_item_id', '=', itemId)
      .where('status', 'in', ['queued', 'encoding', 'embedding'])
      .executeTakeFirst();

    return !!row;
  }

  async activeCount(policyId: string): Promise<number> {
    const row = await this.db
      .selectFrom('conversion_runs')
      .select(({ fn }) => fn.count<number>('id').as('count'))
      .where('policy_id', '=', policyId)
      .where('status', 'in', ['encoding', 'embedding'])
      .executeTakeFirst();

    return Number(row?.count ?? 0);
  }

  async activeRuns(serverId: string): Promise<ConversionRun[]> {
    const rows = await this.db
      .selectFrom('conversion_runs')
      .selectAll()
      .where('server_id', '=', serverId)
      .where('status', 'in', ['encoding', 'embedding'])
      .execute();

    return rows.map((row) => ({
      id: row.id ?? '',
      serverId: row.server_id,
      libraryItemId: row.library_item_id,
      itemTitle: row.item_title ?? 'Untitled audiobook',
      policyId: row.policy_id,
      profileId: row.profile_id,
      status: row.status,
      source: audioSourceSchema.parse(JSON.parse(row.source_json) as unknown),
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      error: row.error,
    }));
  }

  async tryStartRun(id: string, policyId: string, maxParallel: number): Promise<boolean> {
    const result = await this.db
      .updateTable('conversion_runs')
      .set({ status: 'encoding', started_at: new Date().toISOString() })
      .where('id', '=', id)
      .where('status', '=', 'queued')
      .where(({ eb, selectFrom }) =>
        eb(
          selectFrom('conversion_runs as active')
            .select(({ fn }) => fn.count<number>('active.id').as('count'))
            .where('active.policy_id', '=', policyId)
            .where('active.status', 'in', ['encoding', 'embedding']),
          '<',
          maxParallel,
        ),
      )
      .executeTakeFirst();

    return result.numUpdatedRows > 0n;
  }

  async createRun(input: {
    serverId: string;
    libraryItemId: string;
    itemTitle: string;
    policyId: string;
    profileId: string;
    source: AudioSource;
    status: string;
  }): Promise<ConversionRun> {
    const run: ConversionRun = {
      ...input,
      id: randomUUID(),
      source: audioSourceSchema.parse(input.source),
      startedAt: null,
      finishedAt: null,
      error: null,
    };
    await this.db
      .insertInto('conversion_runs')
      .values({
        id: run.id,
        server_id: run.serverId,
        library_item_id: run.libraryItemId,
        item_title: run.itemTitle,
        policy_id: run.policyId,
        profile_id: run.profileId,
        status: run.status,
        abs_task_id: null,
        source_json: JSON.stringify(run.source),
        result_json: null,
        started_at: null,
        finished_at: null,
        error: null,
      })
      .execute();
    return run;
  }

  async updateRun(id: string, status: string, error: string | null = null): Promise<void> {
    await this.db
      .updateTable('conversion_runs')
      .set({
        status,
        error,
        ...(status === 'encoding' ? { started_at: new Date().toISOString() } : {}),
        ...(['succeeded', 'failed', 'skipped'].includes(status)
          ? { finished_at: new Date().toISOString() }
          : {}),
      })
      .where('id', '=', id)
      .execute();
  }

  async runs(): Promise<ConversionRun[]> {
    const rows = await this.db
      .selectFrom('conversion_runs')
      .selectAll()
      .orderBy('started_at', 'desc')
      .limit(100)
      .execute();
    return rows.map((row) => ({
      id: row.id ?? '',
      serverId: row.server_id,
      libraryItemId: row.library_item_id,
      itemTitle: row.item_title ?? 'Untitled audiobook',
      policyId: row.policy_id,
      profileId: row.profile_id,
      status: row.status,
      source: audioSourceSchema.parse(JSON.parse(row.source_json) as unknown),
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      error: row.error,
    }));
  }
}
