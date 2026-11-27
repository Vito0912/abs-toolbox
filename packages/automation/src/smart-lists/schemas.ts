import { z } from 'zod';
import { ruleSchema } from '../rules/index.js';

export const smartPredicateSchema = z.object({
  field: z.enum([
    'author',
    'narrator',
    'genre',
    'tag',
    'series',
    'publisher',
    'language',
    'publishedDecade',
  ]),
  operator: z.enum(['is', 'isNot']),
  value: z.string().trim().min(1),
  valueId: z.string().min(1).optional(),
});
export const smartRuleSchema = ruleSchema(smartPredicateSchema);
export const smartListTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('collection'), libraryId: z.string().min(1) }),
  z.object({
    kind: z.literal('playlist'),
    libraryId: z.string().min(1),
    ownerUserId: z.string().min(1),
  }),
]);
export const smartListOrderSchema = z.object({
  field: z.enum(['title', 'author', 'series', 'publishedYear', 'addedAt']),
  direction: z.enum(['asc', 'desc']),
});
