import type { ConversionCondition } from '@abs-toolbox/automation/converter';

export const inputPresets: { name: string; condition: ConversionCondition }[] = [
  {
    name: 'High bitrate MP3',
    condition: { codecs: ['mp3'], minBitrateKbps: 128, maxBitrateKbps: null, channels: null },
  },
  {
    name: 'Lossless audio',
    condition: {
      codecs: ['flac', 'alac', 'pcm_s16le', 'pcm_s24le'],
      minBitrateKbps: null,
      maxBitrateKbps: null,
      channels: null,
    },
  },
  {
    name: 'Stereo audio',
    condition: { codecs: [], minBitrateKbps: null, maxBitrateKbps: null, channels: 2 },
  },
  {
    name: 'High bitrate AAC',
    condition: { codecs: ['aac'], minBitrateKbps: 128, maxBitrateKbps: null, channels: null },
  },
  {
    name: 'All except Opus',
    condition: {
      codecs: [],
      excludedCodecs: ['opus'],
      minBitrateKbps: null,
      maxBitrateKbps: null,
      channels: null,
    },
  },
  {
    name: 'Any audio',
    condition: { codecs: [], minBitrateKbps: null, maxBitrateKbps: null, channels: null },
  },
] satisfies { name: string; condition: ConversionCondition }[];

export const outputPresets = [
  { name: 'AAC · balanced', codec: 'aac', bitrateKbps: 64, channels: 2, embedMetadata: true },
  { name: 'AAC · small mono', codec: 'aac', bitrateKbps: 48, channels: 1, embedMetadata: true },
  { name: 'AAC · high quality', codec: 'aac', bitrateKbps: 96, channels: 2, embedMetadata: true },
  { name: 'Opus · balanced', codec: 'opus', bitrateKbps: 48, channels: 2, embedMetadata: true },
  { name: 'Opus · small mono', codec: 'opus', bitrateKbps: 32, channels: 1, embedMetadata: true },
  { name: 'Opus · high quality', codec: 'opus', bitrateKbps: 64, channels: 2, embedMetadata: true },
  {
    name: 'Copy · keep source audio',
    codec: 'copy',
    bitrateKbps: 64,
    channels: 2,
    embedMetadata: true,
  },
] as const;

export function describeCondition(condition: ConversionCondition) {
  return [
    condition.excludedCodecs?.length
      ? `${condition.codecs.length ? condition.codecs.join(', ').toUpperCase() + ' except' : 'All except'} ${condition.excludedCodecs.join(', ').toUpperCase()}`
      : condition.codecs.length
        ? condition.codecs.join(', ').toUpperCase()
        : 'Any codec',
    condition.minBitrateKbps !== null && condition.maxBitrateKbps !== null
      ? `${condition.minBitrateKbps}–${condition.maxBitrateKbps} kbps`
      : condition.minBitrateKbps !== null
        ? `≥ ${condition.minBitrateKbps} kbps`
        : condition.maxBitrateKbps !== null
          ? `≤ ${condition.maxBitrateKbps} kbps`
          : null,
    condition.channels === 1 ? 'Mono' : condition.channels === 2 ? 'Stereo' : null,
  ]
    .filter(Boolean)
    .join(' · ');
}
