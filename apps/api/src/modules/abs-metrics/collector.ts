import { collectProfileMetrics } from './profile-metrics.js';
import type { AbsRestClient } from '@abs-toolbox/abs/rest';
import type { MetricSample, MetricScope, MetricsCollectionCache } from './types.js';
import { metric as sample, metricValues } from './metric-values.js';
import { collectUserMetrics } from './user-metrics.js';
import { collectServerMetrics } from './server-metrics.js';
import { sessionInfo } from './listening-metrics.js';

export async function collectMetrics(
  rest: AbsRestClient,
  scope: MetricScope,
  previous: MetricSample[] = [],
  userIds?: Set<string> | null,
  cache?: MetricsCollectionCache,
): Promise<MetricSample[]> {
  if (scope === 'server') {
    return collectServerMetrics(rest);
  }
  if (scope === 'libraries') {
    return collectLibraries(rest);
  }
  if (scope === 'profiles') {
    return collectProfileMetrics(rest, previous, userIds, cache);
  }
  if (scope === 'users') {
    return collectUserMetrics(rest, previous, userIds, cache);
  }
  return collectActivity(rest);
}

async function collectLibraries(rest: AbsRestClient): Promise<MetricSample[]> {
  const { libraries } = await rest.libraries();
  const samples = [sample('libraries', 'Number of ABS libraries.', libraries.length)];
  const authors = new Set<string>();
  const series = new Set<string>();

  for (const library of libraries) {
    const labels = { library_id: library.id, library_name: library.name };
    samples.push(sample('library_info', 'ABS library display metadata.', 1, labels));
    const stats = await rest.metricsLibraryStats(library.id);
    const longestItems = (stats.longestItems ?? []).flatMap((item) =>
      item.duration == null ? [] : [{ ...item, duration: item.duration }],
    );
    const largestItems = (stats.largestItems ?? []).flatMap((item) =>
      item.size == null ? [] : [{ ...item, size: item.size }],
    );
    const filters = await rest.libraryFilterData(library.id);
    for (const author of filters.authors) {
      authors.add(author.id);
    }
    for (const entry of filters.series) {
      series.add(entry.id);
    }
    samples.push(
      ...metricValues(
        'library',
        {
          average_item_duration_seconds:
            stats.totalDuration == null || !stats.totalItems
              ? undefined
              : stats.totalDuration / stats.totalItems,
          average_item_size_bytes:
            stats.totalSize == null || !stats.totalItems
              ? undefined
              : stats.totalSize / stats.totalItems,
          maximum_item_duration_seconds: longestItems.length
            ? Math.max(...longestItems.map((item) => item.duration))
            : undefined,
          maximum_item_size_bytes: largestItems.length
            ? Math.max(...largestItems.map((item) => item.size))
            : undefined,
        },
        labels,
      ),
    );
    const rankedItems = new Map<string, string>();
    for (const item of [...longestItems, ...largestItems]) {
      if (item.title) {
        rankedItems.set(item.id, item.title);
      }
    }
    for (const [itemId, title] of rankedItems) {
      samples.push(
        sample('library_ranked_item_info', 'Metadata for a ranked library item.', 1, {
          ...labels,
          item_id: itemId,
          title,
        }),
      );
    }
    for (const item of longestItems) {
      samples.push(
        sample(
          'library_longest_item_duration_seconds',
          'Duration of an item returned in the ABS longest-items ranking.',
          item.duration,
          { ...labels, item_id: item.id },
        ),
      );
    }
    for (const item of largestItems) {
      samples.push(
        sample(
          'library_largest_item_size_bytes',
          'Size of an item returned in the ABS largest-items ranking.',
          item.size,
          { ...labels, item_id: item.id },
        ),
      );
    }
    for (const author of stats.authorsWithCount ?? []) {
      samples.push(
        sample(
          'library_author_items',
          'Item count for an author returned by ABS library statistics.',
          author.count,
          { ...labels, author_id: author.id, author_name: author.name },
        ),
      );
    }
    for (const genre of stats.genresWithCount ?? []) {
      samples.push(
        sample('library_genre_items', 'Item count for an ABS library genre.', genre.count, {
          ...labels,
          genre: genre.genre,
        }),
      );
    }
    const values = {
      items: stats.totalItems,
      duration_seconds: stats.totalDuration,
      size_bytes: stats.totalSize,
      audio_tracks: stats.numAudioTracks ?? stats.numAudioTrack,
      episodes: stats.totalEpisodes,
      authors: filters.authors.length,
      series: filters.series.length,
      genres: filters.genres.length,
      tags: filters.tags.length,
      narrators: filters.narrators.length,
      publishers: filters.publishers.length,
      languages: filters.languages.length,
    };
    for (const [name, value] of Object.entries(values)) {
      if (value != null) {
        samples.push(
          sample(`library_${name}`, `ABS library ${name.replaceAll('_', ' ')}.`, value, labels),
        );
      }
    }
  }
  samples.push(sample('authors', 'Distinct author IDs across ABS libraries.', authors.size));
  samples.push(sample('series', 'Distinct series IDs across ABS libraries.', series.size));
  return samples;
}

async function collectActivity(rest: AbsRestClient): Promise<MetricSample[]> {
  const remote = await rest.metricsOnline();
  const openSessions = [
    ...new Map(remote.openSessions.map((session) => [session.id, session])).values(),
  ];
  const users = await rest.metricsUsers();
  const names = new Map(users.map((user) => [user.id, user.username ?? user.id]));
  const online = new Set(remote.usersOnline.map((user) => user.id));
  const samples = [
    sample('online_users', 'Number of connected ABS users.', online.size),
    sample(
      'active_sessions',
      'Number of open ABS listening sessions (including paused sessions).',
      openSessions.length,
    ),
  ];

  for (const user of users) {
    const labels = { user_id: user.id, username: names.get(user.id)! };
    samples.push(
      sample(
        'user_online',
        'Whether the ABS user has an online connection.',
        Number(online.has(user.id)),
        labels,
      ),
    );
    samples.push(
      sample(
        'user_active_sessions',
        'Open ABS listening sessions for this user.',
        openSessions.filter((session) => session.userId === user.id).length,
        labels,
      ),
    );
  }
  for (const session of openSessions) {
    const labels = {
      ...(session.userId ? { user_id: session.userId } : {}),
      username: session.userId
        ? (names.get(session.userId) ?? 'User unavailable')
        : 'Anonymous listener',
      session_id: session.id,
    };
    samples.push(
      sample(
        'session_info',
        'Metadata identifying an open ABS session and its playback client.',
        1,
        { ...labels, ...sessionInfo(session) },
      ),
    );
    samples.push(
      ...metricValues(
        'session',
        {
          progress_ratio:
            session.currentTime == null || !session.duration
              ? undefined
              : Math.min(1, session.currentTime / session.duration),
          remaining_seconds:
            session.currentTime == null || session.duration == null
              ? undefined
              : Math.max(0, session.duration - session.currentTime),
          position_seconds: session.currentTime,
          duration_seconds: session.duration,
          listening_seconds: session.timeListening,
          started_timestamp_seconds:
            session.startedAt == null ? undefined : session.startedAt / 1000,
          updated_timestamp_seconds:
            session.updatedAt == null ? undefined : session.updatedAt / 1000,
        },
        labels,
      ),
    );
  }
  return samples;
}

export function renderMetrics(samples: MetricSample[]): string {
  const descriptions = new Set<string>();
  const lines: string[] = [];

  const grouped = [...samples].sort((first, second) => first.name.localeCompare(second.name));
  for (const sample of grouped) {
    if (!Number.isFinite(sample.value)) {
      continue;
    }
    if (!descriptions.has(sample.name)) {
      descriptions.add(sample.name);
      lines.push(`# HELP ${sample.name} ${sample.help}`, `# TYPE ${sample.name} gauge`);
    }
    const labels = Object.entries(sample.labels ?? {})
      .map(
        ([key, value]) =>
          `${key}="${value.replaceAll('\\', '\\\\').replaceAll('\n', '\\n').replaceAll('"', '\\"')}"`,
      )
      .join(',');
    lines.push(`${sample.name}${labels ? `{${labels}}` : ''} ${sample.value}`);
  }
  return `${lines.join('\n')}\n`;
}
