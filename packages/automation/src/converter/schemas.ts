import { rssEncodingOptionsSchema, rssContainerCompatible } from '@abs-toolbox/contracts/api';
import { z } from 'zod';

export const audioSourceSchema = z.object({
  codec: z.string().min(1),
  bitrateKbps: z.number().nonnegative().nullable(),
  channels: z.number().int().positive().nullable(),
});
export const conversionProfileSchema = z
  .object({
    rssEncoding: rssEncodingOptionsSchema.optional(),
    id: z.string().min(1),
    name: z.string().min(1),
    codec: z.enum(['aac', 'opus', 'copy']),
    bitrateKbps: z.number().int().min(8).max(512),
    channels: z.union([z.literal(1), z.literal(2)]),
    embedMetadata: z.boolean(),
  })
  .refine(
    (profile) =>
      !profile.rssEncoding || rssContainerCompatible(profile.codec, profile.rssEncoding.container),
    'Container is incompatible with the selected codec',
  );
export const conversionConditionSchema = z
  .object({
    codecs: z.array(z.string().min(1)),
    excludedCodecs: z.array(z.string().min(1)).optional(),
    minBitrateKbps: z.number().nonnegative().nullable(),
    maxBitrateKbps: z.number().nonnegative().nullable(),
    channels: z.number().int().positive().nullable(),
  })
  .refine(
    (value) =>
      value.minBitrateKbps === null ||
      value.maxBitrateKbps === null ||
      value.minBitrateKbps <= value.maxBitrateKbps,
    'Minimum bitrate exceeds maximum',
  );
export const conversionRuleSchema = z.object({
  id: z.string().min(1),
  policyId: z.string().min(1),
  position: z.number().int().nonnegative(),
  enabled: z.boolean(),
  condition: conversionConditionSchema,
  profileId: z.string().min(1),
  inputProfileId: z.string().min(1).nullable(),
});
