import type {
  AudioSource,
  ConversionCondition,
  ConversionDecision,
  ConversionProfile,
  ConversionRule,
} from './types.js';
export type {
  AudioSource,
  ConversionCondition,
  ConversionDecision,
  ConversionProfile,
  ConversionInputProfile,
  ConversionPolicy,
  ConversionRule,
  ConversionRun,
} from './types.js';
export {
  audioSourceSchema,
  conversionConditionSchema,
  conversionProfileSchema,
  conversionRuleSchema,
} from './schemas.js';

export function conditionMatches(source: AudioSource, condition: ConversionCondition): boolean {
  if (
    condition.excludedCodecs?.some((codec) => codec.toLowerCase() === source.codec.toLowerCase())
  ) {
    return false;
  }
  if (
    condition.codecs.length &&
    !condition.codecs.some((codec) => codec.toLowerCase() === source.codec.toLowerCase())
  ) {
    return false;
  }
  if (
    condition.minBitrateKbps !== null &&
    (source.bitrateKbps === null || source.bitrateKbps < condition.minBitrateKbps)
  ) {
    return false;
  }
  if (
    condition.maxBitrateKbps !== null &&
    (source.bitrateKbps === null || source.bitrateKbps > condition.maxBitrateKbps)
  ) {
    return false;
  }
  if (condition.channels !== null && source.channels !== condition.channels) {
    return false;
  }
  return true;
}

export function simulateConversion(
  source: AudioSource,
  rules: readonly ConversionRule[],
  profiles: ReadonlyMap<string, ConversionProfile>,
): ConversionDecision {
  const rule = [...rules]
    .filter((candidate) => candidate.enabled)
    .sort((a, b) => a.position - b.position)
    .find((candidate) => conditionMatches(source, candidate.condition));
  if (!rule) {
    return {
      action: 'no-rule',
      ruleId: null,
      profileId: null,
      reasons: ['No enabled rule matches the source audio'],
    };
  }
  const profile = profiles.get(rule.profileId);
  if (!profile) {
    return {
      action: 'excluded',
      ruleId: rule.id,
      profileId: rule.profileId,
      reasons: ['The matching rule has no available profile'],
    };
  }
  if (profile.codec === 'copy') {
    return {
      action: 'convert',
      ruleId: rule.id,
      profileId: profile.id,
      reasons: ['The matching rule will combine the source audio without transcoding'],
    };
  }
  const sameCodec = source.codec.toLowerCase() === profile.codec.toLowerCase();
  const sameBitrate =
    source.bitrateKbps !== null && Math.abs(source.bitrateKbps - profile.bitrateKbps) <= 1;
  const sameChannels = source.channels === profile.channels;
  if (sameCodec && sameBitrate && sameChannels) {
    return {
      action: 'compliant',
      ruleId: rule.id,
      profileId: profile.id,
      reasons: ['The source already matches the output profile'],
    };
  }
  return {
    action: 'convert',
    ruleId: rule.id,
    profileId: profile.id,
    reasons: [
      `Rule ${rule.position + 1} matched`,
      `Output: ${profile.codec} ${profile.bitrateKbps} kbps ${profile.channels} channel(s)`,
    ],
  };
}
