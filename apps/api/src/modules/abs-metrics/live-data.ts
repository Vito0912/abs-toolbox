import type { MetricSample, MetricScope } from './types.js';

const profileMetrics = new Set([
  'audiobookshelf_users',
  'audiobookshelf_user_enabled',
  'audiobookshelf_user_locked',
  'audiobookshelf_user_last_online_timestamp_seconds',
  'audiobookshelf_user_in_progress_items',
  'audiobookshelf_user_in_progress_remaining_seconds',
]);
const itemMetrics = new Set([
  'audiobookshelf_user_item_info',
  'audiobookshelf_user_item_progress_ratio',
  'audiobookshelf_user_item_ebook_progress_ratio',
  'audiobookshelf_user_item_position_seconds',
  'audiobookshelf_user_item_duration_seconds',
  'audiobookshelf_user_item_remaining_seconds',
  'audiobookshelf_user_item_finished',
  'audiobookshelf_user_item_updated_timestamp_seconds',
]);

function itemKey(sample: MetricSample): string {
  return JSON.stringify([
    sample.labels?.user_id,
    sample.labels?.item_id,
    sample.labels?.episode_id ?? '',
  ]);
}

export function liveUiSamples(
  scope: MetricScope,
  samples: MetricSample[],
  userId?: string,
): MetricSample[] {
  const finished = new Set(
    samples
      .filter((sample) => sample.name === 'audiobookshelf_user_item_finished' && sample.value === 1)
      .map(itemKey),
  );
  const currentItems = new Set(
    samples
      .filter(
        (sample) =>
          sample.value > 0 &&
          [
            'audiobookshelf_user_item_progress_ratio',
            'audiobookshelf_user_item_ebook_progress_ratio',
            'audiobookshelf_user_item_position_seconds',
          ].includes(sample.name) &&
          !finished.has(itemKey(sample)),
      )
      .map(itemKey),
  );

  return samples.filter((sample) => {
    const labels = sample.labels ?? {};
    if (userId && (labels.user_id || labels.session_id) && labels.user_id !== userId) {
      return false;
    }
    if (scope === 'activity' || scope === 'libraries') {
      return true;
    }
    if (scope === 'server') {
      return !sample.name.startsWith('audiobookshelf_server_year_') && labels.endpoint !== 'year';
    }
    if (scope === 'users') {
      return false;
    }
    if (profileMetrics.has(sample.name)) {
      return true;
    }
    return Boolean(userId) && itemMetrics.has(sample.name) && currentItems.has(itemKey(sample));
  });
}
