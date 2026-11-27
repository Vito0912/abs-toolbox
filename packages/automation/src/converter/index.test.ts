import { describe, expect, it } from 'vitest';
import { conditionMatches, simulateConversion } from './index.js';
import type { ConversionProfile, ConversionRule } from './types.js';

const profile: ConversionProfile = {
  id: 'p',
  name: 'AAC 64k',
  codec: 'aac',
  bitrateKbps: 64,
  channels: 2,
  embedMetadata: true,
};
const rules: ConversionRule[] = [
  {
    id: 'first',
    policyId: 'policy',
    position: 0,
    enabled: true,
    profileId: 'p',
    inputProfileId: null,
    condition: { codecs: ['mp3'], minBitrateKbps: 96, maxBitrateKbps: 320, channels: 2 },
  },
  {
    id: 'second',
    policyId: 'policy',
    position: 1,
    enabled: true,
    profileId: 'p',
    inputProfileId: null,
    condition: { codecs: [], minBitrateKbps: null, maxBitrateKbps: null, channels: null },
  },
];

describe('conversion simulation', () => {
  it('uses the first matching rule with bitrate and channel conditions', () => {
    const result = simulateConversion(
      { codec: 'mp3', bitrateKbps: 128, channels: 2 },
      rules,
      new Map([['p', profile]]),
    );
    expect(result).toMatchObject({ action: 'convert', ruleId: 'first', profileId: 'p' });
  });

  it('skips conversion when the source already matches the target', () => {
    const result = simulateConversion(
      { codec: 'aac', bitrateKbps: 64, channels: 2 },
      rules,
      new Map([['p', profile]]),
    );
    expect(result.action).toBe('compliant');
  });
});

describe('codec exclusions and conflicts', () => {
  it('matches all codecs except exclusions, ignoring case', () => {
    const condition = {
      codecs: [],
      excludedCodecs: ['Opus'],
      minBitrateKbps: null,
      maxBitrateKbps: null,
      channels: null,
    };
    expect(conditionMatches({ codec: 'opus', bitrateKbps: 64, channels: 2 }, condition)).toBe(
      false,
    );
    expect(conditionMatches({ codec: 'mp3', bitrateKbps: 128, channels: 2 }, condition)).toBe(true);
    expect(conditionMatches({ codec: 'flac', bitrateKbps: null, channels: null }, condition)).toBe(
      true,
    );
    expect(
      conditionMatches(
        { codec: 'Opus', bitrateKbps: 64, channels: 2 },
        { ...condition, codecs: ['opus'] },
      ),
    ).toBe(false);
  });

  it('uses rule order to break ties between different outputs, including after a reorder', () => {
    const otherProfile: ConversionProfile = { ...profile, id: 'opus', codec: 'opus' };
    const profiles = new Map([
      ['p', profile],
      ['opus', otherProfile],
    ]);
    const source = { codec: 'mp3', bitrateKbps: 128, channels: 2 };
    const conflicting = [{ ...rules[1]!, profileId: 'opus' }, rules[0]!];
    expect(simulateConversion(source, conflicting, profiles).profileId).toBe('p');
    const reordered = conflicting.map((rule) => ({
      ...rule,
      position: rule.id === 'second' ? 0 : 1,
    }));
    expect(simulateConversion(source, reordered, profiles).profileId).toBe('opus');
    expect(
      simulateConversion(
        source,
        reordered.map((rule) => ({ ...rule, enabled: rule.id !== 'second' })),
        profiles,
      ).profileId,
    ).toBe('p');
  });
});
