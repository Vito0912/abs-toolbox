import type { AbsRestClient } from '@abs-toolbox/abs/rest';
import type { MetricSample } from './types.js';
import { metric, metricValues } from './metric-values.js';

export async function collectServerMetrics(rest: AbsRestClient): Promise<MetricSample[]> {
  const stats = await rest.metricsServerStats();
  const samples = [
    metric(
      'stats_endpoint_supported',
      'Whether this ABS endpoint is available.',
      Number(stats !== null),
      { endpoint: 'server' },
    ),
  ];

  if (stats) {
    for (const [mediaType, group] of Object.entries(stats)) {
      samples.push(
        ...metricValues(
          'server',
          { items: group.numItems, size_bytes: group.totalSize, audio_files: group.numAudioFiles },
          { media_type: mediaType },
        ),
      );
    }
  }
  const year = new Date().getUTCFullYear();
  for (const selectedYear of [year - 1, year]) {
    const annual = await rest.metricsYearStats(selectedYear);
    const labels = { year: String(selectedYear) };
    samples.push(
      metric(
        'stats_endpoint_supported',
        'Whether this ABS endpoint is available.',
        Number(annual !== null),
        { endpoint: 'year', ...labels },
      ),
    );
    if (!annual) {
      continue;
    }
    samples.push(
      ...metricValues(
        'server_year',
        {
          sessions: annual.numListeningSessions,
          books_added: annual.numBooksAdded,
          authors_added: annual.numAuthorsAdded,
          books_added_size_bytes: annual.totalBooksAddedSize,
          books_added_duration_seconds: annual.totalBooksAddedDuration,
          books_size_bytes: annual.totalBooksSize,
          books_duration_seconds: annual.totalBooksDuration,
          listening_seconds: annual.totalListeningTime,
          books: annual.numBooks,
        },
        labels,
      ),
    );
    for (const author of annual.topAuthors ?? []) {
      samples.push(
        metric(
          'server_year_author_listening_seconds',
          'Annual listening time attributed by ABS to a top author.',
          author.time,
          { ...labels, author_name: author.name },
        ),
      );
    }
    for (const narrator of annual.topNarrators ?? []) {
      samples.push(
        metric(
          'server_year_narrator_listening_seconds',
          'Annual listening time attributed by ABS to a top narrator.',
          narrator.time,
          { ...labels, narrator: narrator.name },
        ),
      );
    }
    for (const genre of annual.topGenres ?? []) {
      samples.push(
        metric(
          'server_year_genre_listening_seconds',
          'Annual listening time attributed by ABS to a top genre.',
          genre.time,
          { ...labels, genre: genre.genre },
        ),
      );
    }
  }
  return samples;
}
