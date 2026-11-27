import { hasAbsScanCache } from '@abs-toolbox/abs/rest';
import { matchesRule } from '@abs-toolbox/automation/smart-lists';
import { normalizeLibraryItem } from '@abs-toolbox/abs/normalization';
import type { NormalizedLibraryItem } from '@abs-toolbox/contracts/domain';
import type {
  SmartRule,
  FilterResult,
  SmartListItemGateway,
  SmartListTarget,
  SmartPredicate,
} from '@abs-toolbox/automation/smart-lists';
import type { SmartListRestReader, SmartListUserReader } from './types.js';

export class AbsSmartListItemGateway implements SmartListItemGateway {
  private readonly requests = new Map<string, Promise<Map<string, NormalizedLibraryItem>>>();

  constructor(
    private readonly admin: SmartListRestReader,
    private readonly userFor: SmartListUserReader,
  ) {}

  private async clientFor(target: SmartListTarget): Promise<SmartListRestReader> {
    if (target.kind === 'collection') {
      return this.admin;
    }

    return this.userFor(target.ownerUserId);
  }

  private async query(
    target: SmartListTarget,
    filter?: string,
  ): Promise<Map<string, NormalizedLibraryItem>> {
    const key = JSON.stringify([
      target.kind,
      target.libraryId,
      target.kind === 'playlist' ? target.ownerUserId : null,
      filter ?? null,
    ]);
    let request = this.requests.get(key);
    if (!request) {
      request = (async () => {
        const items = new Map<string, NormalizedLibraryItem>();
        const client = await this.clientFor(target);
        for await (const raw of client.libraryItems(target.libraryId, filter)) {
          const item = normalizeLibraryItem(raw);
          if (item) {
            if (item.libraryId !== target.libraryId)
              throw new Error('ABS returned an item from another library');
            items.set(item.id, item);
          } else if (!(
            raw &&
            typeof raw === 'object' &&
            'mediaType' in raw &&
            raw.mediaType === 'podcast'
          )) {
            throw new Error(
              'ABS returned unreadable book metadata. Synchronization stopped to preserve collection membership.',
            );
          }
        }
        return items;
      })();
      this.requests.set(key, request);
    }
    return request;
  }

  private async filters(predicate: SmartPredicate, target: SmartListTarget): Promise<string[]> {
    const value = predicate.value;
    const selected = (entity: { id: string; name: string }) =>
      predicate.valueId
        ? entity.id === predicate.valueId
        : entity.name.toLocaleLowerCase() === value.toLocaleLowerCase();
    const data = await (await this.clientFor(target)).libraryFilterData(target.libraryId);
    const names = (values: string[]) =>
      values.filter((candidate) => candidate.toLocaleLowerCase() === value.toLocaleLowerCase());
    const encode = (group: string, candidate: string) =>
      `${group}.${Buffer.from(candidate).toString('base64')}`;
    if (['author', 'series'].includes(predicate.field)) {
      const entries = predicate.field === 'author' ? data.authors : data.series;
      if (!entries.some(selected))
        throw new Error(
          `The selected ${predicate.field} “${predicate.value}” is unavailable in this library.`,
        );
    }
    switch (predicate.field) {
      case 'author':
        return data.authors.filter(selected).map((author) => encode('authors', author.id));
      case 'series':
        return data.series.filter(selected).map((series) => encode('series', series.id));
      case 'genre':
        return names(data.genres).map((name) => encode('genres', name));
      case 'tag':
        return names(data.tags).map((name) => encode('tags', name));
      case 'narrator':
        return names(data.narrators).map((name) => encode('narrators', name));
      case 'publisher':
        return names(data.publishers).map((name) => encode('publishers', name));
      case 'language':
        return names(data.languages).map((name) => encode('languages', name));
      case 'publishedDecade': {
        const decade = value.replace(/s$/, '');
        return data.publishedDecades.some((candidate) => candidate.replace(/s$/, '') === decade)
          ? [encode('publishedDecades', decade)]
          : [];
      }
    }
  }

  async filter(predicate: SmartPredicate, target: SmartListTarget): Promise<FilterResult> {
    const filters = await this.filters(predicate, target);
    if (hasAbsScanCache()) {
      const all = await this.query(target);
      const complete =
        !predicate.valueId ||
        [...all.values()].every((item) =>
          predicate.field === 'author'
            ? item.authorIds !== undefined
            : predicate.field === 'series'
              ? item.seriesIds !== undefined
              : true,
        );
      if (complete) {
        const items = new Map(
          [...all].filter(([, item]) => matchesRule({ type: 'predicate', predicate }, item)),
        );
        return { ids: new Set(items.keys()), items };
      }
    }
    const positive = new Map<string, NormalizedLibraryItem>();
    for (const filter of filters) {
      for (const [id, item] of await this.query(target, filter)) {
        positive.set(id, item);
      }
    }
    if (predicate.operator === 'is') {
      return { ids: new Set(positive.keys()), items: positive };
    }
    const all = await this.query(target);
    const negative = new Map([...all].filter(([id]) => !positive.has(id)));
    return { ids: new Set(negative.keys()), items: negative };
  }

  async getItem(itemId: string): Promise<NormalizedLibraryItem | null> {
    return normalizeLibraryItem(await this.admin.libraryItem(itemId));
  }
}

export async function bindSmartRule(
  rule: SmartRule,
  reader: SmartListRestReader,
  libraryId: string,
): Promise<SmartRule> {
  const data = await reader.libraryFilterData(libraryId);
  function bind(node: SmartRule): SmartRule {
    if (node.type === 'group') return { ...node, children: node.children.map(bind) };
    const predicate = node.predicate;
    if (!['author', 'series'].includes(predicate.field)) {
      return {
        type: 'predicate',
        predicate: { field: predicate.field, operator: predicate.operator, value: predicate.value },
      };
    }
    const entities = predicate.field === 'author' ? data.authors : data.series;
    const matches = entities.filter((entity) =>
      predicate.valueId
        ? entity.id === predicate.valueId
        : entity.name.toLocaleLowerCase() === predicate.value.toLocaleLowerCase(),
    );
    if (matches.length !== 1)
      throw new Error(
        matches.length
          ? `Multiple ${predicate.field} entries have the name “${predicate.value}”. Select one by ID in JSON.`
          : `The selected ${predicate.field} “${predicate.value}” is unavailable in this library. Choose an available value.`,
      );
    return {
      type: 'predicate',
      predicate: { ...predicate, value: matches[0]!.name, valueId: matches[0]!.id },
    };
  }
  return bind(rule);
}
