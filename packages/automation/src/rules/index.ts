import { z } from 'zod';
import type { RuleNode } from './types.js';
export type { RuleNode } from './types.js';

export function ruleSchema<T extends z.ZodType>(
  predicateSchema: T,
): z.ZodType<RuleNode<z.infer<T>>> {
  const schema: z.ZodType = z.lazy(() =>
    z.discriminatedUnion('type', [
      z.object({
        type: z.literal('group'),
        operator: z.enum(['and', 'or']),
        children: z.array(schema).min(1),
      }),
      z.object({ type: z.literal('predicate'), predicate: predicateSchema }),
    ]),
  );
  return schema as z.ZodType<RuleNode<z.infer<T>>>;
}

export function evaluateRule<T, TPredicate>(
  rule: RuleNode<TPredicate>,
  value: T,
  evaluatePredicate: (predicate: TPredicate, value: T) => boolean,
): boolean {
  if (rule.type === 'predicate') {
    return evaluatePredicate(rule.predicate, value);
  }
  return rule.operator === 'and'
    ? rule.children.every((child) => evaluateRule(child, value, evaluatePredicate))
    : rule.children.some((child) => evaluateRule(child, value, evaluatePredicate));
}

export function intersect<T>(sets: ReadonlyArray<ReadonlySet<T>>): Set<T> {
  if (sets.length === 0) {
    return new Set();
  }
  const ordered = [...sets].sort((a, b) => a.size - b.size);
  const smallest = ordered[0];
  if (!smallest) {
    return new Set();
  }
  return new Set([...smallest].filter((item) => ordered.every((set) => set.has(item))));
}

export function union<T>(sets: ReadonlyArray<ReadonlySet<T>>): Set<T> {
  return new Set(sets.flatMap((set) => [...set]));
}
