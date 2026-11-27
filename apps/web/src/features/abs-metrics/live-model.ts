import type {
  AbsServerStatistics,
  LiveItem,
  LiveLibrary,
  LiveModel,
  LiveSession,
  LiveUser,
  RankedItem,
} from './types.js';

function sortedRanks(values: Map<string, RankedItem>): RankedItem[] {
  return [...values.values()].sort((first, second) => second.value.value - first.value.value);
}

export function buildLiveModel(server: AbsServerStatistics): LiveModel {
  const samples = server.groups.flatMap((group) => group.samples);
  const titles = new Map<string, { title: string; subtitle: string }>();
  const libraryNames = new Map<string, string>();
  for (const sample of samples) {
    const labels = sample.labels ?? {};
    if (labels.library_id && labels.library_name) {
      libraryNames.set(labels.library_id, labels.library_name);
    }
    if (labels.item_id && labels.title) {
      titles.set(
        JSON.stringify([
          labels.library_id ?? '',
          labels.user_id ?? '',
          labels.item_id,
          labels.episode_id ?? '',
        ]),
        { title: labels.title, subtitle: labels.subtitle ?? '' },
      );
      if (labels.user_id) {
        titles.set(JSON.stringify(['', labels.user_id, labels.item_id, labels.episode_id ?? '']), {
          title: labels.title,
          subtitle: labels.subtitle ?? '',
        });
      }
    }
  }
  const totals: LiveModel['totals'] = {};
  const libraries = new Map<string, LiveLibrary>();
  const users = new Map<string, LiveUser>();
  const sessions = new Map<string, LiveSession>();
  const items = new Map<string, LiveItem>();

  for (const sample of samples) {
    const labels = sample.labels ?? {};
    const name = sample.name.replace(/^audiobookshelf_/, '');
    if (labels.user_id) {
      const user = users.get(labels.user_id) ?? {
        id: labels.user_id,
        name: labels.username ?? 'Unnamed user',
        values: {},
      };
      if (
        !labels.item_id &&
        !labels.session_id &&
        Object.keys(labels).every((label) => ['user_id', 'username', 'user_type'].includes(label))
      ) {
        user.values[name.replace(/^user_/, '')] = sample;
      }
      users.set(user.id, user);
    }
    if (name.startsWith('session_') && labels.session_id) {
      const session = sessions.get(labels.session_id) ?? {
        id: labels.session_id,
        userId: labels.user_id ?? '',
        username: labels.username ?? 'Unnamed user',
        title: 'Title unavailable',
        library: '',
        client: 'Client unavailable',
        device: '',
        platform: '',
        values: {},
      };
      session.values[name.replace(/^session_/, '')] = sample;
      if (name === 'session_info') {
        session.title = labels.title || 'Title unavailable';
        session.library = libraryNames.get(labels.library_id ?? '') ?? labels.library_name ?? '';
        session.client =
          labels.client && labels.client !== 'unknown' ? labels.client : 'Client unavailable';
        session.device = labels.device ?? '';
        session.platform = [labels.browser, labels.os].filter(Boolean).join(' · ');
      }
      sessions.set(session.id, session);
      continue;
    }
    if (name.startsWith('user_item_') && labels.item_id) {
      const key = JSON.stringify([labels.user_id, labels.item_id, labels.episode_id ?? '']);
      const info = titles.get(
        JSON.stringify(['', labels.user_id ?? '', labels.item_id, labels.episode_id ?? '']),
      );
      const item = items.get(key) ?? {
        id: key,
        title: info?.title || 'Title unavailable',
        subtitle: info?.subtitle ?? '',
        values: {},
      };
      item.values[name.replace(/^user_item_/, '')] = sample;
      items.set(key, item);
      continue;
    }
    if (name.startsWith('library_') && labels.library_id && !labels.user_id) {
      const library = libraries.get(labels.library_id) ?? {
        id: labels.library_id,
        name: libraryNames.get(labels.library_id) ?? 'Unnamed library',
        values: {},
        largest: [],
        longest: [],
      };
      if (labels.item_id) {
        const info = titles.get(JSON.stringify([labels.library_id, '', labels.item_id, '']));
        const rank = {
          id: labels.item_id,
          title: info?.title || 'Title unavailable',
          value: sample,
        };
        if (name === 'library_largest_item_size_bytes') {
          library.largest.push(rank);
        }
        if (name === 'library_longest_item_duration_seconds') {
          library.longest.push(rank);
        }
      } else if (!labels.author_id && !labels.genre) {
        library.values[name.replace(/^library_/, '')] = sample;
      }
      libraries.set(library.id, library);
      continue;
    }
    if (
      !labels.user_id &&
      !labels.library_id &&
      (!Object.keys(labels).length || labels.media_type === 'total')
    ) {
      totals[name.replace(/^server_/, '')] = sample;
    }
  }
  for (const key of ['items', 'size_bytes']) {
    const values = [...libraries.values()].map((library) => library.values[key]);
    if (!totals[key] && values.length > 0 && values.every((value) => value !== undefined)) {
      totals[key] = {
        name: `audiobookshelf_server_${key}`,
        help: '',
        value: values.reduce((sum, value) => sum + value!.value, 0),
      };
    }
  }
  for (const library of libraries.values()) {
    library.largest = sortedRanks(new Map(library.largest.map((item) => [item.id, item])));
    library.longest = sortedRanks(new Map(library.longest.map((item) => [item.id, item])));
  }
  return {
    totals,
    libraries: [...libraries.values()].sort((a, b) => a.name.localeCompare(b.name)),
    users: [...users.values()].sort((a, b) => a.name.localeCompare(b.name)),
    sessions: [...sessions.values()].sort(
      (a, b) =>
        a.username.localeCompare(b.username) ||
        a.client.localeCompare(b.client) ||
        a.id.localeCompare(b.id),
    ),
    items: [...items.values()]
      .filter(
        (item) =>
          item.values.finished?.value !== 1 &&
          ((item.values.progress_ratio?.value ?? 0) > 0 ||
            (item.values.position_seconds?.value ?? 0) > 0 ||
            (item.values.ebook_progress_ratio?.value ?? 0) > 0),
      )
      .sort((a, b) => a.title.localeCompare(b.title)),
  };
}
