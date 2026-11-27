import type { ScanSchedule } from '@abs-toolbox/contracts/api';
import type { SqliteConversionRepository } from '@abs-toolbox/database';
import type { ConverterService } from '../modules/converter/service.js';
import type { BackfillInput } from '../modules/converter/types.js';
import type {
  ConversionInputProfile,
  ConversionPolicy,
  ConversionProfile,
  ConversionRule,
} from '@abs-toolbox/automation/converter';

export class ConverterController {
  constructor(
    private readonly repository: SqliteConversionRepository,
    private readonly service: ConverterService,
  ) {}

  scanSettings() {
    return this.repository.scanSettings();
  }
  saveScanSettings(input: ScanSchedule) {
    return this.repository.saveScanSettings(input);
  }
  profiles() {
    return this.repository.profiles();
  }
  inputProfiles() {
    return this.repository.inputProfiles();
  }
  policies() {
    return this.repository.policies();
  }
  rules(policyId: string) {
    return this.repository.rules(policyId);
  }
  runs() {
    return this.repository.runs();
  }

  createProfile(input: Omit<ConversionProfile, 'id'>) {
    return this.repository.saveProfile(input);
  }
  updateProfile(id: string, input: Omit<ConversionProfile, 'id'>) {
    return this.repository.updateProfile(id, input);
  }
  createInputProfile(input: Omit<ConversionInputProfile, 'id'>) {
    return this.repository.saveInputProfile(input);
  }
  updateInputProfile(id: string, input: Omit<ConversionInputProfile, 'id'>) {
    return this.repository.updateInputProfile(id, input);
  }
  createPolicy(input: Omit<ConversionPolicy, 'id'>) {
    return this.repository.savePolicy(input);
  }
  updatePolicy(id: string, input: Omit<ConversionPolicy, 'id'>) {
    return this.repository.updatePolicy(id, input);
  }

  createRule(input: Omit<ConversionRule, 'id'>) {
    return this.repository.saveRule(input);
  }

  createRules(policyId: string, inputProfileIds: string[], profileId: string) {
    return this.repository.saveRules(policyId, inputProfileIds, profileId);
  }

  setRuleEnabled(id: string, enabled: boolean) {
    return this.repository.setRuleEnabled(id, enabled);
  }

  moveRule(id: string, direction: 'up' | 'down') {
    return this.repository.moveRule(id, direction);
  }

  deleteProfile(id: string) {
    return this.repository.deleteProfile(id);
  }
  deleteInputProfile(id: string) {
    return this.repository.deleteInputProfile(id);
  }
  deletePolicy(id: string) {
    return this.repository.deletePolicy(id);
  }
  deleteRun(id: string) {
    return this.repository.deleteRun(id);
  }

  deleteRule(id: string) {
    return this.repository.deleteRule(id);
  }

  preview(serverId: string, itemId: string, policyId: string) {
    return this.service.preview(serverId, itemId, policyId);
  }

  previewBackfill(input: BackfillInput) {
    return this.service.previewBackfill(input);
  }

  async startBackfill(input: BackfillInput) {
    return { jobId: await this.service.startBackfill(input) };
  }
}
