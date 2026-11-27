import { z } from 'zod';
import { simulateConversion } from '@abs-toolbox/automation/converter';
import { DeferJobError, PermanentJobError } from '@abs-toolbox/automation/jobs';
import type {
  AudioSource,
  ConversionPolicy,
  ConversionProfile,
  ConversionRun,
} from '@abs-toolbox/automation/converter';
import type { DomainEventBus, Unsubscribe } from '@abs-toolbox/automation/events';
import type { JobEngine } from '@abs-toolbox/automation/jobs';
import type { SqliteConversionRepository } from '@abs-toolbox/database';
import type { ToolboxMetrics } from '@abs-toolbox/automation/observability';
import type { AbsServerService } from '../abs/server-service.js';
import type { BackfillInput, BackfillPreview } from './types.js';

const evaluateSchema = z.object({
  serverId: z.string(),
  libraryId: z.string(),
  itemId: z.string(),
  policyId: z.string().optional(),
});
const encodeSchema = z.object({
  runId: z.string(),
  serverId: z.string(),
  itemId: z.string(),
  profileId: z.string(),
  policyId: z.string(),
});
const embedSchema = z.object({ runId: z.string(), serverId: z.string(), itemId: z.string() });
const backfillSchema = z.object({
  serverId: z.string(),
  libraryId: z.string(),
  policyId: z.string(),
});

export class ConverterService {
  private readonly subscriptions: Unsubscribe[] = [];

  constructor(
    private readonly repository: SqliteConversionRepository,
    private readonly servers: AbsServerService,
    private readonly jobs: JobEngine,
    private readonly bus: DomainEventBus,
    private readonly metrics: ToolboxMetrics,
  ) {}

  start(): void {
    this.jobs.register('conversion.evaluate', evaluateSchema, async (payload) =>
      this.evaluate(payload.serverId, payload.libraryId, payload.itemId, payload.policyId),
    );
    this.jobs.register('conversion.encode', encodeSchema, (payload) => this.encode(payload));
    this.jobs.register('conversion.embed-metadata', embedSchema, (payload) => this.embed(payload));
    this.jobs.register('conversion.backfill', backfillSchema, (payload) =>
      this.scanBackfill(payload),
    );
    for (const type of ['abs.library.item.added', 'abs.library.item.updated'] as const) {
      this.subscriptions.push(
        this.bus.subscribe(type, async (event) => {
          await this.jobs.enqueue(
            'conversion.evaluate',
            { serverId: event.serverId, libraryId: event.item.libraryId, itemId: event.item.id },
            { dedupeKey: `conversion-evaluate:${event.serverId}:${event.item.id}` },
          );
        }),
      );
    }
    this.subscriptions.push(
      this.bus.subscribe('abs.task.finished', async (event) => {
        if (!event.itemId) {
          return;
        }
        if (event.action === 'encode-m4b') {
          const run = await this.repository.activeRun(event.serverId, event.itemId, 'encoding');
          if (!run) {
            return;
          }
          if (event.failed) {
            await this.completeRun(run, 'failed', event.error);
            return;
          }
          const profile = (await this.repository.profiles()).find(
            (candidate) => candidate.id === run.profileId,
          );
          if (profile?.embedMetadata) {
            await this.jobs.enqueue(
              'conversion.embed-metadata',
              { runId: run.id, serverId: run.serverId, itemId: run.libraryItemId },
              { dedupeKey: `conversion-embed:${run.id}` },
            );
          } else {
            await this.completeRun(run, 'succeeded');
          }
        }
        if (event.action === 'embed-metadata') {
          const run = await this.repository.activeRun(event.serverId, event.itemId, 'embedding');
          if (run) {
            await this.completeRun(run, event.failed ? 'failed' : 'succeeded', event.error);
          }
        }
      }),
    );
  }

  stop(): void {
    for (const unsubscribe of this.subscriptions.splice(0)) {
      unsubscribe();
    }
  }

  async preview(serverId: string, itemId: string, policyId: string) {
    const source = await (await this.servers.adminRestClient(serverId)).audioSource(itemId);
    if (!source) {
      return { source: null, decision: null };
    }
    const rules = await this.repository.rules(policyId);
    const profiles = new Map(
      (await this.repository.profiles()).map((profile) => [profile.id, profile]),
    );
    return { source, decision: simulateConversion(source, rules, profiles) };
  }

  private async evaluate(
    serverId: string,
    libraryId: string,
    itemId: string,
    policyId?: string | string[],
  ): Promise<void> {
    const policies = (await this.repository.policies(serverId, libraryId))
      .filter(
        (policy) =>
          policy.enabled &&
          (!policyId ||
            (Array.isArray(policyId) ? policyId.includes(policy.id) : policy.id === policyId)),
      )
      .sort((a, b) => Number(b.libraryId !== null) - Number(a.libraryId !== null));
    if (policies.length === 0 || (await this.repository.hasActiveRun(serverId, itemId))) {
      return;
    }
    const rest = await this.servers.adminRestClient(serverId);
    const details = await rest.audioDetails(itemId);
    if (!details) {
      return;
    }
    const source = details.source;
    const profiles = new Map(
      (await this.repository.profiles()).map((profile) => [profile.id, profile]),
    );
    for (const policy of policies) {
      const decision = simulateConversion(source, await this.repository.rules(policy.id), profiles);
      if (decision.action !== 'convert' || !decision.profileId) {
        continue;
      }
      if (await this.repository.hasSucceeded(serverId, itemId, policy.id, decision.profileId)) {
        return;
      }
      const run = await this.repository.createRun({
        serverId,
        libraryItemId: itemId,
        itemTitle: details.title,
        policyId: policy.id,
        profileId: decision.profileId,
        source,
        status: policy.dryRun ? 'skipped' : 'queued',
      });
      if (!policy.dryRun) {
        await this.jobs.enqueue(
          'conversion.encode',
          { runId: run.id, serverId, itemId, profileId: decision.profileId, policyId: policy.id },
          {
            dedupeKey: `conversion-encode:${serverId}:${itemId}`,
            runAfter: new Date(Date.now() + policy.startDelaySeconds * 1000),
          },
        );
      }
      return;
    }
  }

  async previewBackfill(input: BackfillInput): Promise<BackfillPreview> {
    const policy = await this.requirePolicy(input);
    const rest = await this.servers.adminRestClient(input.serverId);
    const rules = await this.repository.rules(policy.id);
    const profiles = new Map(
      (await this.repository.profiles()).map((profile) => [profile.id, profile]),
    );
    const result: BackfillPreview = {
      scanned: 0,
      wouldConvert: 0,
      compliant: 0,
      excluded: 0,
      unavailable: 0,
    };

    for await (const item of rest.libraryItems(input.libraryId)) {
      result.scanned += 1;

      const source = await rest.audioSource(item.id);
      if (!source) {
        result.unavailable += 1;
        continue;
      }

      const decision = simulateConversion(source, rules, profiles);
      if (decision.action === 'convert') {
        result.wouldConvert += 1;
      } else if (decision.action === 'compliant') {
        result.compliant += 1;
      } else {
        result.excluded += 1;
      }
    }

    return result;
  }

  async startBackfill(input: BackfillInput): Promise<string> {
    await this.requirePolicy(input);

    const result = await this.jobs.enqueue('conversion.backfill', input, {
      dedupeKey: `conversion-backfill:${input.serverId}:${input.libraryId}:${input.policyId}`,
    });

    return result.id;
  }

  private async requirePolicy(input: BackfillInput): Promise<ConversionPolicy> {
    const policy = (await this.repository.policies()).find(
      (candidate) => candidate.id === input.policyId,
    );

    if (!policy?.enabled) {
      throw new Error('Choose an enabled conversion policy');
    }
    if (policy.serverId && policy.serverId !== input.serverId) {
      throw new Error('This policy belongs to another ABS server');
    }
    if (policy.libraryId && policy.libraryId !== input.libraryId) {
      throw new Error('This policy belongs to another library');
    }

    return policy;
  }

  private async scanBackfill(input: BackfillInput): Promise<void> {
    await this.requirePolicy(input);
    const rest = await this.servers.adminRestClient(input.serverId);

    for await (const item of rest.libraryItems(input.libraryId)) {
      await this.jobs.enqueue(
        'conversion.evaluate',
        { ...input, itemId: item.id },
        { dedupeKey: `conversion-evaluate:${input.serverId}:${item.id}` },
      );
    }
  }

  private async encode(payload: z.infer<typeof encodeSchema>): Promise<void> {
    const queued = await this.repository.activeRun(payload.serverId, payload.itemId, 'queued');
    if (!queued || queued.id !== payload.runId) {
      return;
    }

    const profile = (await this.repository.profiles()).find(
      (item) => item.id === payload.profileId,
    );
    const policy = (await this.repository.policies()).find((item) => item.id === payload.policyId);
    if (!profile || !policy) {
      throw new PermanentJobError('Conversion profile or policy is missing');
    }

    const reserved = await this.repository.tryStartRun(
      payload.runId,
      policy.id,
      policy.maxParallel,
    );
    if (!reserved) {
      throw new DeferJobError(new Date(Date.now() + 15_000));
    }

    try {
      await (
        await this.servers.adminRestClient(payload.serverId)
      ).encodeM4b(payload.itemId, {
        codec: profile.codec,
        bitrateKbps: profile.bitrateKbps,
        channels: profile.channels,
      });
    } catch (error) {
      await this.completeRun(
        queued,
        'failed',
        error instanceof Error ? error.message : String(error),
      );
      throw new PermanentJobError('ABS rejected the encoding request');
    }
  }

  private async embed(payload: z.infer<typeof embedSchema>): Promise<void> {
    const run =
      (await this.repository.activeRun(payload.serverId, payload.itemId, 'encoding')) ??
      (await this.repository.activeRun(payload.serverId, payload.itemId, 'embedding'));
    if (!run || run.id !== payload.runId) {
      return;
    }

    await this.repository.updateRun(payload.runId, 'embedding');

    try {
      await (await this.servers.adminRestClient(payload.serverId)).embedMetadata(payload.itemId);
    } catch (error) {
      await this.completeRun(run, 'failed', error instanceof Error ? error.message : String(error));
      throw new PermanentJobError('ABS rejected the metadata request');
    }
  }

  async scanPolicies(serverId: string, policyIds: string[]): Promise<void> {
    const policies = (await this.repository.policies(serverId)).filter(
      (policy) => policy.enabled && (policyIds.includes('all') || policyIds.includes(policy.id)),
    );
    if (!policies.length) return;
    const rest = await this.servers.adminRestClient(serverId);
    for (const library of (await rest.libraries()).libraries) {
      if (
        library['mediaType'] === 'podcast' ||
        !policies.some((policy) => !policy.libraryId || policy.libraryId === library.id)
      )
        continue;
      for await (const item of rest.libraryItems(library.id)) {
        if (item['isMissing'] || item['mediaType'] === 'podcast') continue;
        await this.evaluate(
          serverId,
          library.id,
          item.id,
          policies.map((policy) => policy.id),
        );
      }
    }
  }

  async reconcileServer(serverId: string): Promise<void> {
    const rest = await this.servers.adminRestClient(serverId);
    const activeTasks = await rest.activeTasks();
    const profiles = new Map(
      (await this.repository.profiles()).map((profile) => [profile.id, profile]),
    );

    for (const run of await this.repository.activeRuns(serverId)) {
      const action = run.status === 'encoding' ? 'encode-m4b' : 'embed-metadata';
      const task = activeTasks.find(
        (item) => item.action === action && item.data.libraryItemId === run.libraryItemId,
      );
      if (task) {
        continue;
      }

      if (run.status === 'embedding') {
        await this.jobs.enqueue(
          'conversion.embed-metadata',
          { runId: run.id, serverId: run.serverId, itemId: run.libraryItemId },
          { dedupeKey: `conversion-embed:${run.id}` },
        );
        continue;
      }

      const source = await rest.audioSource(run.libraryItemId);
      const profile = profiles.get(run.profileId);
      if (!source || !profile || !this.matchesTarget(source, profile)) {
        await this.completeRun(
          run,
          'failed',
          'Encoding task outcome could not be verified after reconnect',
        );
        continue;
      }

      if (profile.embedMetadata) {
        await this.jobs.enqueue(
          'conversion.embed-metadata',
          { runId: run.id, serverId: run.serverId, itemId: run.libraryItemId },
          { dedupeKey: `conversion-embed:${run.id}` },
        );
      } else {
        await this.completeRun(run, 'succeeded');
      }
    }
  }

  private async completeRun(
    run: ConversionRun,
    status: 'succeeded' | 'failed',
    error: string | null = null,
  ): Promise<void> {
    await this.repository.updateRun(run.id, status, error);
    if (run.startedAt) {
      this.metrics.conversionDuration.observe(
        { status },
        Math.max(0, (Date.now() - new Date(run.startedAt).getTime()) / 1000),
      );
    }

    if (status === 'failed') {
      await this.bus.publish({
        type: 'toolbox.conversion.failed',
        serverId: run.serverId,
        itemId: run.libraryItemId,
        itemTitle: run.itemTitle,
        error,
        occurredAt: new Date().toISOString(),
      });
      return;
    }

    const profile = (await this.repository.profiles()).find((item) => item.id === run.profileId);
    if (!profile) {
      return;
    }

    await this.bus.publish({
      type: 'toolbox.conversion.succeeded',
      serverId: run.serverId,
      itemId: run.libraryItemId,
      itemTitle: run.itemTitle,
      source: run.source,
      target: {
        codec: profile.codec,
        bitrateKbps: profile.bitrateKbps,
        channels: profile.channels,
      },
      occurredAt: new Date().toISOString(),
    });
  }

  private matchesTarget(source: AudioSource, profile: ConversionProfile): boolean {
    return (
      source.codec.toLowerCase() === profile.codec.toLowerCase() &&
      source.channels === profile.channels &&
      source.bitrateKbps !== null &&
      Math.abs(source.bitrateKbps - profile.bitrateKbps) <= 2
    );
  }
}
