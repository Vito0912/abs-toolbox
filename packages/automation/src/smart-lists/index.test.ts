import { describe, expect, it, vi } from 'vitest';
import type { NormalizedLibraryItem } from '@abs-toolbox/contracts/domain';
import {
  compilePlan,
  evaluatePlan,
  matchesRule,
  reconcileSmartList,
  type SmartList,
  type SmartListItemGateway,
} from './index.js';

const item = (
  id: string,
  authors: string[],
  narrators: string[],
  genres: string[] = [],
  tags: string[] = [],
): NormalizedLibraryItem => ({
  id,
  libraryId: 'library',
  title: id,
  authors,
  narrators,
  genres,
  tags,
  series: [],
  publisher: null,
  language: null,
  publishedYear: null,
  addedAt: null,
});
const items = [
  item('one', ['X'], ['Y'], ['Fantasy']),
  item('two', ['X'], ['Z'], [], ['Favorite']),
  item('three', ['Q'], ['Y']),
];
const leaf = (field: 'author' | 'narrator' | 'genre' | 'tag', value: string) => ({
  type: 'predicate' as const,
  predicate: { field, operator: 'is' as const, value },
});
const rule = {
  type: 'group' as const,
  operator: 'and' as const,
  children: [
    leaf('author', 'X'),
    {
      type: 'group' as const,
      operator: 'or' as const,
      children: [leaf('narrator', 'Y'), leaf('tag', 'Favorite')],
    },
  ],
};
const gateway: SmartListItemGateway = {
  filter: vi.fn(async (predicate) => {
    const matches = items.filter((candidate) =>
      matchesRule(leaf(predicate.field as 'author', predicate.value), candidate),
    );
    return {
      ids: new Set(matches.map((candidate) => candidate.id)),
      items: new Map(matches.map((candidate) => [candidate.id, candidate])),
    };
  }),
  getItem: async (id) => items.find((candidate) => candidate.id === id) ?? null,
};

describe('smart collection planning', () => {
  it('calculates nested set algebra and agrees with local matching', async () => {
    const result = await evaluatePlan(
      compilePlan(rule),
      { kind: 'collection', libraryId: 'library' },
      gateway,
    );
    expect(result.ids).toEqual(
      new Set(
        items.filter((candidate) => matchesRule(rule, candidate)).map((candidate) => candidate.id),
      ),
    );
    expect(result.ids).toEqual(new Set(['one', 'two']));
  });

  it('uses one request for duplicate leaves', async () => {
    const filter = vi.fn(gateway.filter);
    const duplicateGateway = { ...gateway, filter };
    await evaluatePlan(
      compilePlan({
        type: 'group',
        operator: 'or',
        children: [leaf('author', 'X'), leaf('author', 'X')],
      }),
      { kind: 'collection', libraryId: 'library' },
      duplicateGateway,
    );
    expect(filter).toHaveBeenCalledTimes(1);
  });

  it('waits for first collection match instead of creating an empty collection', async () => {
    const list: SmartList = {
      id: 'smart',
      serverId: 'server',
      name: 'None',
      target: { kind: 'collection', libraryId: 'library' },
      rule: leaf('author', 'Missing'),
      order: { field: 'title', direction: 'asc' },
      enabled: true,
      absTargetId: null,
      status: 'pending',
      lastReconciledAt: null,
      lastError: null,
    };
    const adapter = {
      loadMembers: vi.fn(),
      create: vi.fn(),
      addMembers: vi.fn(),
      removeMembers: vi.fn(),
      reorder: vi.fn(),
    };
    const repository = {
      get: vi.fn(),
      findEnabledForLibrary: vi.fn(),
      saveMembership: vi.fn(),
      getMembership: vi.fn(),
    };
    const result = await reconcileSmartList(list, gateway, adapter, repository);
    expect(result.status).toBe('waiting-for-first-match');
    expect(adapter.create).not.toHaveBeenCalled();
  });
});
