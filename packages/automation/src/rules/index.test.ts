import { describe, expect, it } from 'vitest';
import { evaluateRule, intersect, union } from './index.js';

describe('boolean rules and sets', () => {
  it('evaluates nested AND/OR groups', () => {
    const rule = {
      type: 'group' as const,
      operator: 'and' as const,
      children: [
        { type: 'predicate' as const, predicate: 'a' },
        {
          type: 'group' as const,
          operator: 'or' as const,
          children: [
            { type: 'predicate' as const, predicate: 'b' },
            { type: 'predicate' as const, predicate: 'c' },
          ],
        },
      ],
    };
    expect(evaluateRule(rule, new Set(['a', 'c']), (p, v) => v.has(p))).toBe(true);
    expect(evaluateRule(rule, new Set(['a']), (p, v) => v.has(p))).toBe(false);
  });

  it('combines sets', () => {
    expect(intersect([new Set([1, 2]), new Set([2, 3])])).toEqual(new Set([2]));
    expect(union([new Set([1, 2]), new Set([2, 3])])).toEqual(new Set([1, 2, 3]));
  });
});
