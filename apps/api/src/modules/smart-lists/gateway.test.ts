import { withAbsScanCache } from '@abs-toolbox/abs/rest';
import { describe, expect, it } from 'vitest';
import {
  compilePlan,
  evaluatePlan,
  matchesRule,
  type SmartRule,
} from '@abs-toolbox/automation/smart-lists';
import { normalizeLibraryItem } from '@abs-toolbox/abs/normalization';
import { AbsSmartListItemGateway } from './gateway.js';
import type { SmartListRestReader } from './types.js';

const makeItem = (
  id: string,
  author: string,
  narrator: string,
  genres: string[],
  tags: string[],
) => ({
  id,
  libraryId: 'library',
  mediaType: 'book',
  media: {
    metadata: { title: id, authors: [{ name: author }], narrators: [narrator], genres },
    tags,
  },
});
const rawItems = [
  makeItem('one', 'X', 'Y', ['Fantasy'], []),
  makeItem('two', 'X', 'Z', [], ['Favorite']),
  makeItem('three', 'Q', 'Y', ['Fantasy'], []),
];
const leaf = (field: 'author' | 'narrator' | 'genre' | 'tag', value: string) => ({
  type: 'predicate' as const,
  predicate: { field, operator: 'is' as const, value },
});
const rule: SmartRule = {
  type: 'group',
  operator: 'and',
  children: [
    leaf('author', 'X'),
    { type: 'group', operator: 'or', children: [leaf('narrator', 'Y'), leaf('tag', 'Favorite')] },
  ],
};

describe('ABS Smart List query gateway', () => {
  it('maps display names to ABS filter IDs and matches local rule semantics', async () => {
    const requests: string[] = [];
    const reader: SmartListRestReader = {
      libraryFilterData: async () => ({
        authors: [{ id: 'author-x', name: 'X' }],
        series: [],
        genres: ['Fantasy'],
        tags: ['Favorite'],
        narrators: ['Y', 'Z'],
        publishers: [],
        languages: [],
        publishedDecades: [],
      }),
      async *libraryItems(_libraryId, filter) {
        requests.push(filter ?? 'all');
        if (!filter) {
          yield* rawItems;
          return;
        }
        const [group, encoded] = filter.split('.');
        const value = Buffer.from(encoded ?? '', 'base64').toString();
        for (const item of rawItems) {
          if (
            group === 'authors' &&
            value === 'author-x' &&
            item.media.metadata.authors[0]?.name === 'X'
          ) {
            yield item;
          }
          if (group === 'narrators' && item.media.metadata.narrators.includes(value)) {
            yield item;
          }
          if (group === 'tags' && item.media.tags.includes(value)) {
            yield item;
          }
        }
      },
      libraryItem: async (id) => rawItems.find((item) => item.id === id) ?? null,
    };
    const gateway = new AbsSmartListItemGateway(reader, async () => reader);
    const remote = await evaluatePlan(
      compilePlan(rule),
      { kind: 'collection', libraryId: 'library' },
      gateway,
    );
    const local = rawItems
      .map(normalizeLibraryItem)
      .filter((item) => item && matchesRule(rule, item))
      .map((item) => item?.id);
    expect(remote.ids).toEqual(new Set(local));
    expect(remote.ids).toEqual(new Set(['one', 'two']));
    expect(requests).toContain(`authors.${Buffer.from('author-x').toString('base64')}`);
  });

  it('uses each playlist owner reader and keeps their filter caches separate', async () => {
    const requestedOwners: string[] = [];
    const readerFor = (items: typeof rawItems): SmartListRestReader => ({
      libraryFilterData: async () => ({
        authors: [{ id: 'author-x', name: 'X' }],
        series: [],
        genres: [],
        tags: [],
        narrators: [],
        publishers: [],
        languages: [],
        publishedDecades: [],
      }),
      async *libraryItems() {
        yield* items;
      },
      libraryItem: async (id) => items.find((item) => item.id === id) ?? null,
    });
    const admin = readerFor([]);
    const owners = new Map([
      ['alice', readerFor([makeItem('one', 'X', 'Y', [], [])])],
      ['bob', readerFor([makeItem('two', 'X', 'Z', [], [])])],
    ]);
    const gateway = new AbsSmartListItemGateway(admin, async (userId) => {
      requestedOwners.push(userId);
      const reader = owners.get(userId);
      if (!reader) {
        throw new Error(`No managed credential for ${userId}`);
      }
      return reader;
    });
    const cache = new Map();
    const plan = compilePlan(leaf('author', 'X'));

    const alice = await evaluatePlan(
      plan,
      { kind: 'playlist', libraryId: 'library', ownerUserId: 'alice' },
      gateway,
      cache,
    );
    const bob = await evaluatePlan(
      plan,
      { kind: 'playlist', libraryId: 'library', ownerUserId: 'bob' },
      gateway,
      cache,
    );

    expect(alice.ids).toEqual(new Set(['one']));
    expect(bob.ids).toEqual(new Set(['two']));
    expect(requestedOwners).toEqual(['alice', 'alice', 'bob', 'bob']);
  });
});

it('excludes both series from the chosen author with single-object ABS series metadata', async () => {
  const { bindSmartRule } = await import('./gateway.js');
  const books = [
    {
      id: 'keep',
      author: 'Cliff Allister',
      authorId: 'cliff',
      series: { id: 'other', name: 'Other series' },
    },
    {
      id: 'excluded-one',
      author: 'Cliff Allister',
      authorId: 'cliff',
      series: { id: 'krayt', name: 'Die Hegemonie von Krayt' },
    },
    {
      id: 'excluded-two',
      author: 'Cliff Allister',
      authorId: 'cliff',
      series: { id: 'dunkle', name: 'Die dunkle Ebene' },
    },
    { id: 'standalone', author: 'Cliff Allister', authorId: 'cliff', series: null },
    { id: 'other-author', author: 'Someone else', authorId: 'someone', series: null },
  ].map(({ id, author, authorId, series }) => ({
    id,
    libraryId: 'library',
    mediaType: 'book',
    media: { metadata: { title: id, authors: [{ id: authorId, name: author }], series } },
  }));
  const reader: SmartListRestReader = {
    libraryFilterData: async () => ({
      authors: [{ id: 'cliff', name: 'Cliff Allister' }],
      series: [
        { id: 'krayt', name: 'Die Hegemonie von Krayt' },
        { id: 'dunkle', name: 'Die dunkle Ebene' },
      ],
      genres: [],
      tags: [],
      narrators: [],
      publishers: [],
      languages: [],
      publishedDecades: [],
    }),
    async *libraryItems(_libraryId, filter) {
      const [group, encoded] = filter?.split('.') ?? [];
      const id = Buffer.from(encoded ?? '', 'base64').toString();
      yield* books.filter(
        (book) =>
          !filter ||
          (group === 'authors'
            ? book.media.metadata.authors[0]?.id === id
            : (Array.isArray(book.media.metadata.series)
                ? book.media.metadata.series
                : [book.media.metadata.series]
              ).some((series) => series?.id === id)),
      );
    },
    libraryItem: async (id) => books.find((book) => book.id === id) ?? null,
  };
  const rule: SmartRule = {
    type: 'group',
    operator: 'and',
    children: [
      {
        type: 'predicate',
        predicate: { field: 'author', operator: 'is', value: 'Cliff Allister' },
      },
      {
        type: 'predicate',
        predicate: { field: 'series', operator: 'isNot', value: 'Die Hegemonie von Krayt' },
      },
      {
        type: 'predicate',
        predicate: { field: 'series', operator: 'isNot', value: 'Die dunkle Ebene' },
      },
    ],
  };
  const bound = await bindSmartRule(rule, reader, 'library');
  const result = await withAbsScanCache(() =>
    evaluatePlan(
      compilePlan(bound),
      { kind: 'collection', libraryId: 'library' },
      new AbsSmartListItemGateway(reader, async () => reader),
    ),
  );
  expect(result.ids).toEqual(new Set(['keep', 'standalone']));
  expect(
    books
      .map(normalizeLibraryItem)
      .filter((item) => item && matchesRule(bound, item))
      .map((item) => item!.id),
  ).toEqual(['keep', 'standalone']);
  const renamed = normalizeLibraryItem(books[1])!;
  renamed.series = ['Renamed series'];
  expect(matchesRule(bound, renamed)).toBe(false);
  await expect(
    bindSmartRule(
      { type: 'predicate', predicate: { field: 'series', operator: 'isNot', value: 'Missing' } },
      reader,
      'library',
    ),
  ).rejects.toThrow('unavailable');
});

it('stops on unreadable metadata instead of silently broadening an exclusion', async () => {
  const reader: SmartListRestReader = {
    libraryFilterData: async () => ({
      authors: [],
      series: [{ id: 'series', name: 'Excluded' }],
      genres: [],
      tags: [],
      narrators: [],
      publishers: [],
      languages: [],
      publishedDecades: [],
    }),
    async *libraryItems() {
      yield {
        id: 'book',
        libraryId: 'library',
        mediaType: 'book',
        media: { metadata: { series: 42 } },
      };
    },
    libraryItem: async () => null,
  };
  const gateway = new AbsSmartListItemGateway(reader, async () => reader);
  await expect(
    gateway.filter(
      { field: 'series', operator: 'isNot', value: 'Excluded', valueId: 'series' },
      { kind: 'collection', libraryId: 'library' },
    ),
  ).rejects.toThrow('unreadable book metadata');
});

it('falls back to authoritative ABS ID filters when shared-scan summaries omit IDs', async () => {
  const requests: string[] = [];
  const reader: SmartListRestReader = {
    libraryFilterData: async () => ({
      authors: [{ id: 'author-x', name: 'Renamed X' }],
      series: [],
      genres: [],
      tags: [],
      narrators: [],
      publishers: [],
      languages: [],
      publishedDecades: [],
    }),
    async *libraryItems(_libraryId, filter) {
      requests.push(filter ?? 'all');
      yield* filter ? [rawItems[0]!] : rawItems;
    },
    libraryItem: async () => null,
  };
  const gateway = new AbsSmartListItemGateway(reader, async () => reader);
  const result = await withAbsScanCache(() =>
    gateway.filter(
      { field: 'author', operator: 'is', value: 'Old X', valueId: 'author-x' },
      { kind: 'collection', libraryId: 'library' },
    ),
  );
  expect(result.ids).toEqual(new Set(['one']));
  expect(requests).toEqual(['all', `authors.${Buffer.from('author-x').toString('base64')}`]);
});
