import type { AbsMetricsListeningStats, AbsMetricsSession } from '@abs-toolbox/abs/rest';
import type { MetricSample } from './types.js';
import { addValue, metric, metricValues } from './metric-values.js';

const dayMilliseconds = 86_400_000;
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function listeningCalendarMetrics(
  stats: AbsMetricsListeningStats,
  labels: Record<string, string>,
  now = Date.now(),
): MetricSample[] {
  if (!stats.days) {
    return [];
  }
  const today = Math.floor(now / dayMilliseconds) * dayMilliseconds;
  const days = Object.entries(stats.days)
    .map(([date, seconds]) => ({ date, seconds, time: Date.parse(`${date}T00:00:00Z`) }))
    .filter(
      (day) =>
        Number.isFinite(day.time) &&
        new Date(day.time).toISOString().slice(0, 10) === day.date &&
        day.time <= today,
    )
    .sort((first, second) => first.time - second.time);
  const active = days.filter((day) => day.seconds > 0);
  const samples: MetricSample[] = [];
  const months = new Map<string, number>();

  for (const day of days) {
    if (day.time >= today - 365 * dayMilliseconds) {
      samples.push(
        metric(
          'user_daily_listening_seconds',
          'Listening time on an ABS calendar date; date is a label, not a sample timestamp.',
          day.seconds,
          { ...labels, date: day.date },
        ),
      );
    }
    addValue(months, day.date.slice(0, 7), day.seconds);
  }
  const monthCutoff = new Date(today);
  monthCutoff.setUTCMonth(monthCutoff.getUTCMonth() - 23, 1);
  for (const [month, seconds] of months) {
    if (Date.parse(`${month}-01T00:00:00Z`) >= monthCutoff.getTime()) {
      samples.push(
        metric(
          'user_monthly_listening_seconds',
          'Listening time grouped by ABS calendar month.',
          seconds,
          { ...labels, month },
        ),
      );
    }
  }
  for (const window of [7, 30, 90, 365]) {
    const selected = days.filter((day) => day.time >= today - (window - 1) * dayMilliseconds);
    samples.push(
      ...metricValues(
        'user_window',
        {
          listening_seconds: selected.reduce((sum, day) => sum + day.seconds, 0),
          active_days: selected.filter((day) => day.seconds > 0).length,
        },
        { ...labels, window: `${window}d` },
      ),
    );
  }
  let longestStreak = 0;
  let streak = 0;
  let previous = -Infinity;
  for (const day of active) {
    streak = day.time - previous === dayMilliseconds ? streak + 1 : 1;
    longestStreak = Math.max(longestStreak, streak);
    previous = day.time;
  }
  const currentStreak = previous >= today - dayMilliseconds ? streak : 0;
  samples.push(
    ...metricValues(
      'user',
      {
        active_days: active.length,
        current_streak_days: currentStreak,
        longest_streak_days: longestStreak,
        average_active_day_listening_seconds: active.length
          ? active.reduce((sum, day) => sum + day.seconds, 0) / active.length
          : 0,
      },
      labels,
    ),
  );
  return samples;
}

export function listeningItemMetrics(
  stats: AbsMetricsListeningStats,
  labels: Record<string, string>,
): MetricSample[] {
  if (!stats.items) {
    return [];
  }
  const samples: MetricSample[] = [];
  const genres = new Map<string, number>();
  const narrators = new Map<string, number>();
  const authors = new Map<string, { id: string; name: string; seconds: number }>();

  for (const [itemId, item] of Object.entries(stats.items)) {
    if (item.timeListening == null) {
      continue;
    }
    const itemLabels = { ...labels, item_id: itemId };
    samples.push(
      metric(
        'user_item_listening_seconds',
        'Lifetime listening time attributed by ABS to a library item.',
        item.timeListening,
        itemLabels,
      ),
    );
    if (item.mediaMetadata?.title) {
      samples.push(
        metric(
          'user_listened_item_info',
          'Metadata for an item in the user listening history.',
          1,
          { ...itemLabels, title: item.mediaMetadata.title },
        ),
      );
    }
    const metadata = item.mediaMetadata;
    const authorList =
      metadata?.authors ??
      ((metadata?.authorName ?? metadata?.author)
        ? [{ name: metadata?.authorName ?? metadata?.author ?? '' }]
        : []);
    for (const author of authorList) {
      const id = 'id' in author ? (author.id ?? '') : '';
      const key = id ? `id:${id}` : `name:${author.name}`;
      const current = authors.get(key) ?? { id, name: author.name, seconds: 0 };
      current.seconds += item.timeListening;
      authors.set(key, current);
    }
    for (const narrator of new Set(metadata?.narrators ?? [])) {
      addValue(narrators, narrator, item.timeListening);
    }
    for (const genre of new Set(metadata?.genres ?? [])) {
      addValue(genres, genre, item.timeListening);
    }
  }
  for (const author of authors.values()) {
    samples.push(
      metric(
        'user_author_listening_seconds',
        'Item listening time attributed to each credited author; coauthor totals overlap.',
        author.seconds,
        { ...labels, author_id: author.id, author_name: author.name },
      ),
    );
  }
  for (const [narrator, seconds] of narrators) {
    samples.push(
      metric(
        'user_narrator_listening_seconds',
        'Item listening time attributed to each credited narrator; totals may overlap.',
        seconds,
        { ...labels, narrator },
      ),
    );
  }
  for (const [genre, seconds] of genres) {
    samples.push(
      metric(
        'user_genre_listening_seconds',
        'Item listening time attributed to each genre; totals may overlap.',
        seconds,
        { ...labels, genre },
      ),
    );
  }
  return samples;
}

export function sessionInfo(session: AbsMetricsSession): Record<string, string> {
  return {
    item_id: session.libraryItemId ?? '',
    episode_id: session.episodeId ?? '',
    library_id: session.libraryId ?? '',
    media_type: session.mediaType ?? 'unknown',
    title: session.displayTitle ?? session.mediaMetadata?.title ?? '',
    client: session.deviceInfo?.clientName ?? 'unknown',
    device: session.deviceInfo?.deviceName ?? '',
    browser: session.deviceInfo?.browserName ?? '',
    os: session.deviceInfo?.osName ?? '',
    play_method: session.playMethod == null ? 'unknown' : String(session.playMethod),
  };
}

export function sessionHistoryMetrics(
  sessions: AbsMetricsSession[],
  labels: Record<string, string>,
): MetricSample[] {
  const samples: MetricSample[] = [];
  const dimensions = [
    'media_type',
    'library_id',
    'client',
    'play_method',
    'hour',
    'year',
    'month',
  ] as const;
  const listening = new Map<string, number>();
  const counts = new Map<string, number>();
  const lengths: number[] = [];
  const date = new Date();
  const cutoff = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 23, 1);

  for (const session of sessions) {
    const info = sessionInfo(session);
    const started = session.startedAt == null ? null : new Date(session.startedAt);
    const values: Record<(typeof dimensions)[number], string | undefined> = {
      media_type: info.media_type,
      library_id: info.library_id || undefined,
      client: info.client,
      play_method: info.play_method,
      hour: started ? String(started.getUTCHours()).padStart(2, '0') : undefined,
      year: started ? String(started.getUTCFullYear()) : undefined,
      month: started && started.getTime() >= cutoff ? started.toISOString().slice(0, 7) : undefined,
    };
    for (const dimension of dimensions) {
      const value = values[dimension];
      if (value === undefined) {
        continue;
      }
      const key = JSON.stringify([dimension, value]);
      addValue(counts, key, 1);
      if (session.timeListening != null) {
        addValue(listening, key, session.timeListening);
      }
    }
    if (session.timeListening != null) {
      lengths.push(session.timeListening);
    }
  }
  for (const [key, count] of counts) {
    const [dimension, value] = JSON.parse(key) as [string, string];
    const family = dimension === 'library_id' ? 'library' : dimension;
    samples.push(
      metric(
        `user_${family}_sessions`,
        `Historical ABS session count by ${dimension}; hour and year use UTC.`,
        count,
        { ...labels, [dimension]: value },
      ),
    );
    if (listening.has(key)) {
      samples.push(
        metric(
          `user_${family}_listening_seconds`,
          `Historical ABS listening time by ${dimension}; hour and year use UTC.`,
          listening.get(key)!,
          { ...labels, [dimension]: value },
        ),
      );
    }
  }
  lengths.sort((first, second) => first - second);
  if (lengths.length) {
    for (const quantile of [0.5, 0.9, 0.95, 1]) {
      const value = lengths[Math.max(0, Math.ceil(quantile * lengths.length) - 1)]!;
      samples.push(
        metric(
          'user_session_listening_quantile_seconds',
          'Nearest-rank quantile of historical session listening times.',
          value,
          { ...labels, quantile: String(quantile) },
        ),
      );
    }
    samples.push(
      ...metricValues(
        'user_session',
        {
          average_listening_seconds:
            lengths.reduce((sum, value) => sum + value, 0) / lengths.length,
          maximum_listening_seconds: lengths[lengths.length - 1],
          minimum_listening_seconds: lengths[0],
        },
        labels,
      ),
    );
  }
  for (const weekday of weekdays) {
    const selected = sessions.filter(
      (session) =>
        session.startedAt != null && weekdays[new Date(session.startedAt).getUTCDay()] === weekday,
    );
    samples.push(
      metric(
        'user_weekday_sessions',
        'Historical session count by UTC start weekday.',
        selected.length,
        { ...labels, weekday },
      ),
    );
  }
  return samples;
}
