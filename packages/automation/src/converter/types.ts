import type { RssEncodingSettings } from '@abs-toolbox/contracts/api';
export interface AudioSource {
  codec: string;
  bitrateKbps: number | null;
  channels: number | null;
}

export interface ConversionProfile {
  rssEncoding?: RssEncodingSettings | undefined;
  id: string;
  name: string;
  codec: 'aac' | 'opus' | 'copy';
  bitrateKbps: number;
  channels: 1 | 2;
  embedMetadata: boolean;
}

export interface ConversionPolicy {
  id: string;
  name: string;
  serverId: string | null;
  libraryId: string | null;
  enabled: boolean;
  maxParallel: number;
  startDelaySeconds: number;
  dryRun: boolean;
}

export interface ConversionCondition {
  codecs: string[];
  excludedCodecs?: string[] | undefined;
  minBitrateKbps: number | null;
  maxBitrateKbps: number | null;
  channels: number | null;
}

export interface ConversionInputProfile {
  id: string;
  name: string;
  condition: ConversionCondition;
}

export interface ConversionRule {
  id: string;
  policyId: string;
  position: number;
  enabled: boolean;
  condition: ConversionCondition;
  profileId: string;
  inputProfileId: string | null;
}

export interface ConversionDecision {
  action: 'convert' | 'compliant' | 'excluded' | 'no-rule';
  ruleId: string | null;
  profileId: string | null;
  reasons: string[];
}

export interface ConversionRun {
  id: string;
  serverId: string;
  libraryItemId: string;
  itemTitle: string;
  policyId: string;
  profileId: string;
  status: string;
  source: AudioSource;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
}
