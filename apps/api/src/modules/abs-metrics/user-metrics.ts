import { collectionError } from './collection-error.js';
import type { AbsRestClient } from '@abs-toolbox/abs/rest';
import type { MetricSample, MetricsCollectionCache } from './types.js';
import { metric, metricValues, timestamp } from './metric-values.js';
import {
  listeningCalendarMetrics,
  listeningItemMetrics,
  sessionHistoryMetrics,
  sessionInfo,
} from './listening-metrics.js';

export async function collectUserMetrics(
  rest: AbsRestClient,
  previous: MetricSample[],
  userIds?: Set<string> | null,
  cache: MetricsCollectionCache = { userSessions: new Map() },
): Promise<MetricSample[]> {
  const users = await rest.metricsUsers();
  cache.userErrors ??= new Map();
  const samples: MetricSample[] = [];
  const currentIds = new Set(users.map((user) => user.id));
  for (const id of cache.userSessions.keys()) {
    if (!currentIds.has(id)) {
      cache.userSessions.delete(id);
      cache.userErrors.delete(id);
    }
  }

  for (const id of cache.userErrors.keys()) {
    if (!currentIds.has(id)) {
      cache.userErrors.delete(id);
    }
  }

  for (const listedUser of users) {
    const cached = previous.filter((sample) => sample.labels?.user_id === listedUser.id);
    if (userIds && !userIds.has(listedUser.id) && cached.length > 0) {
      samples.push(...cached);
      continue;
    }
    try {
      const userSamples: MetricSample[] = [];
      const user = listedUser;
      if (user.id !== listedUser.id) {
        throw new Error('Unexpected ABS user details');
      }
      const labels = { user_id: user.id, username: user.username ?? user.id, user_type: user.type };
      const stats = await rest.metricsUserListening(user.id);
      const sessions = await rest.metricsSessionHistory(
        user.id,
        userIds ? cache.userSessions.get(user.id) : undefined,
      );
      const latest = sessions[0];
      cache.userSessions.set(user.id, sessions);
      userSamples.push(
        ...metricValues(
          'user',
          {
            listening_seconds: stats.totalTime,
            listened_items:
              stats.numItems ?? (stats.items ? Object.keys(stats.items).length : undefined),
            listening_today_seconds: stats.today,
            sessions: sessions.length,
            last_session_started_timestamp_seconds: timestamp(latest?.startedAt),
            last_session_updated_timestamp_seconds: timestamp(latest?.updatedAt),
            last_session_listening_seconds: latest?.timeListening,
            last_session_position_seconds: latest?.currentTime,
            last_session_duration_seconds: latest?.duration,
          },
          labels,
        ),
      );
      if (latest) {
        userSamples.push(
          metric(
            'user_last_session_info',
            'Most recent ABS listening session, with media and client metadata.',
            1,
            { ...labels, session_id: latest.id, ...sessionInfo(latest) },
          ),
        );
      }
      for (const [weekday, seconds] of Object.entries(stats.dayOfWeek ?? {})) {
        userSamples.push(
          metric(
            'user_weekday_listening_seconds',
            'Listening time grouped by ABS calendar weekday.',
            seconds,
            { ...labels, weekday },
          ),
        );
      }
      userSamples.push(
        ...listeningCalendarMetrics(stats, labels),
        ...listeningItemMetrics(stats, labels),
        ...sessionHistoryMetrics(sessions, labels),
      );
      cache.userErrors.delete(listedUser.id);
      samples.push(...userSamples);
    } catch (error) {
      cache.userErrors.set(listedUser.id, collectionError(error));
      if (cached.length) {
        samples.push(...cached);
      }
    }
  }
  return samples;
}
