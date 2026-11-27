import type { AbsRestClient, AbsMetricsUser } from '@abs-toolbox/abs/rest';
import { collectionError } from './collection-error.js';
import type { MetricSample, MetricsCollectionCache } from './types.js';
import { addValue, metric, metricValues, timestamp } from './metric-values.js';

function progressMetrics(user: AbsMetricsUser, labels: Record<string, string>): MetricSample[] {
  if (!user.mediaProgress) {
    return [];
  }
  const progress = user.mediaProgress;
  const samples: MetricSample[] = [];
  const inProgress = progress.filter(
    (item) =>
      !item.isFinished &&
      ((item.progress ?? 0) > 0 || (item.currentTime ?? 0) > 0 || (item.ebookProgress ?? 0) > 0),
  );
  const finished = progress.filter((item) => item.isFinished);
  samples.push(
    ...metricValues(
      'user',
      {
        tracked_items: progress.length,
        finished_items: finished.length,
        in_progress_items: inProgress.length,
        not_started_items: progress.length - finished.length - inProgress.length,
        hidden_items: progress.filter((item) => item.hideFromContinueListening).length,
        finished_books: finished.filter((item) => !item.episodeId).length,
        finished_episodes: finished.filter((item) => Boolean(item.episodeId)).length,
        in_progress_remaining_seconds: inProgress.every(
          (item) => item.duration != null && item.currentTime != null,
        )
          ? inProgress.reduce(
              (sum, item) => sum + Math.max(0, item.duration! - item.currentTime!),
              0,
            )
          : undefined,
      },
      labels,
    ),
  );

  const completions = new Map<string, number>();
  for (const item of progress) {
    if (item.isFinished && item.finishedAt != null && item.finishedAt <= Date.now()) {
      const finishedDate = new Date(item.finishedAt);
      const mediaType = item.episodeId ? 'podcast_episode' : 'book';
      addValue(completions, `${finishedDate.getUTCFullYear()}/${mediaType}`, 1);
    }
    if (!item.libraryItemId) {
      continue;
    }
    const itemLabels = { ...labels, item_id: item.libraryItemId, episode_id: item.episodeId ?? '' };
    samples.push(
      metric('user_item_info', 'Display metadata for an ABS user progress record.', 1, {
        ...itemLabels,
        title: item.displayTitle ?? '',
        subtitle: item.displaySubtitle ?? '',
      }),
    );
    samples.push(
      ...metricValues(
        'user_item',
        {
          progress_ratio: item.progress,
          ebook_progress_ratio: item.ebookProgress,
          position_seconds: item.currentTime,
          duration_seconds: item.duration,
          remaining_seconds:
            item.duration == null || item.currentTime == null
              ? undefined
              : item.isFinished
                ? 0
                : Math.max(0, item.duration - item.currentTime),
          finished: Number(item.isFinished),
          hidden:
            item.hideFromContinueListening === undefined
              ? undefined
              : Number(item.hideFromContinueListening),
          started_timestamp_seconds: timestamp(item.startedAt),
          finished_timestamp_seconds: timestamp(item.finishedAt),
          updated_timestamp_seconds: timestamp(item.lastUpdate),
        },
        itemLabels,
      ),
    );
  }
  for (const [key, count] of completions) {
    const [year, mediaType] = key.split('/');
    samples.push(
      metric(
        'user_year_finished_items',
        'Finished items by UTC completion year and media type, based on current ABS progress records.',
        count,
        { ...labels, year: year!, media_type: mediaType! },
      ),
    );
  }
  return samples;
}

export async function collectProfileMetrics(
  rest: AbsRestClient,
  previous: MetricSample[],
  userIds?: Set<string> | null,
  cache: MetricsCollectionCache = { userSessions: new Map() },
): Promise<MetricSample[]> {
  const users = await rest.metricsUsers();
  const samples = [metric('users', 'Number of ABS users.', users.length)];
  cache.userProfileErrors ??= new Map();
  const ids = new Set(users.map((user) => user.id));
  for (const id of cache.userProfileErrors.keys()) {
    if (!ids.has(id)) {
      cache.userProfileErrors.delete(id);
    }
  }
  for (const listed of users) {
    const cached = previous.filter((sample) => sample.labels?.user_id === listed.id);
    if (userIds && !userIds.has(listed.id) && cached.length > 0) {
      samples.push(...cached);
      continue;
    }
    const labels = {
      user_id: listed.id,
      username: listed.username ?? listed.id,
      user_type: listed.type,
    };
    try {
      const user = await rest.metricsUser(listed.id);
      if (user.id !== listed.id) {
        throw new Error('Unexpected ABS user details');
      }
      samples.push(
        ...metricValues(
          'user',
          {
            last_online_timestamp_seconds: timestamp(user.lastSeen),
            created_timestamp_seconds: timestamp(user.createdAt),
            enabled: user.isActive === undefined ? undefined : Number(user.isActive),
            locked: user.isLocked === undefined ? undefined : Number(user.isLocked),
            bookmarks: user.bookmarks?.length,
          },
          labels,
        ),
        ...progressMetrics(user, labels),
      );
      cache.userProfileErrors.delete(listed.id);
    } catch (error) {
      cache.userProfileErrors.set(listed.id, collectionError(error));
      if (cached.length) {
        samples.push(...cached);
      } else {
        samples.push(
          ...metricValues(
            'user',
            {
              enabled: listed.isActive === undefined ? undefined : Number(listed.isActive),
              last_online_timestamp_seconds: timestamp(listed.lastSeen),
            },
            labels,
          ),
        );
      }
    }
  }
  return samples;
}
