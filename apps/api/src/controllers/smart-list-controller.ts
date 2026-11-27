import { smartRuleSchema, type SmartList } from '@abs-toolbox/automation/smart-lists';
import type { SqliteSmartListRepository } from '@abs-toolbox/database';
import type { SmartListService } from '../modules/smart-lists/service.js';
import type { SmartListInput, SmartListUpdateInput } from './types.js';

export class SmartListController {
  constructor(
    private readonly repository: SqliteSmartListRepository,
    private readonly service: SmartListService,
  ) {}

  delete(id: string) {
    return this.service.remove(id, () => this.repository.delete(id));
  }

  async list() {
    const lists = await this.repository.list();

    return Promise.all(lists.map((list) => this.response(list)));
  }

  private async response(list: SmartList) {
    return {
      id: list.id,
      serverId: list.serverId,
      libraryId: list.target.libraryId,
      name: list.name,
      enabled: list.enabled,
      scanMode: list.scanMode ?? 'on-boot',
      scanIntervalMinutes: list.scanIntervalMinutes ?? 60,
      targetKind: list.target.kind,
      absTargetId: list.absTargetId,
      rule: list.rule,
      order: list.order,
      status: list.status,
      lastReconciledAt: list.lastReconciledAt,
      lastError: list.lastError,
      matches: (await this.repository.getMembership(list.id)).size,
    };
  }

  async create(input: SmartListInput) {
    const list = await this.service.create({
      serverId: input.serverId,
      name: input.name,
      target: this.target(input),
      rule: smartRuleSchema.parse(input.rule),
      order: input.order,
      enabled: input.enabled,
      scanMode: input.scanMode,
      scanIntervalMinutes: input.scanIntervalMinutes,
    });

    return this.response(list);
  }

  async update(id: string, input: SmartListUpdateInput) {
    const list = await this.service.update(id, {
      name: input.name,
      rule: smartRuleSchema.parse(input.rule),
      order: input.order,
      enabled: input.enabled,
      scanMode: input.scanMode,
      scanIntervalMinutes: input.scanIntervalMinutes,
    });

    return list ? this.response(list) : null;
  }

  history(id: string) {
    return this.repository.history(id);
  }

  preview(input: SmartListInput) {
    return this.service.preview({
      serverId: input.serverId,
      target: this.target(input),
      rule: smartRuleSchema.parse(input.rule),
    });
  }

  async reconcile(id: string): Promise<boolean> {
    const list = await this.repository.get(id);
    if (!list) {
      return false;
    }

    await this.service.enqueue(id, 'manual');
    return true;
  }

  private target(input: SmartListInput) {
    return input.target.kind === 'collection'
      ? { kind: 'collection' as const, libraryId: input.libraryId }
      : {
          kind: 'playlist' as const,
          libraryId: input.libraryId,
          ownerUserId: input.target.ownerUserId,
        };
  }
}
