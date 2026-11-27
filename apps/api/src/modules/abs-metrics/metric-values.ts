import type { MetricSample } from './types.js';

export function metric(
  name: string,
  help: string,
  value: number,
  labels?: Record<string, string>,
): MetricSample {
  return { name: `audiobookshelf_${name}`, help, value, ...(labels ? { labels } : {}) };
}

export function metricValues(
  prefix: string,
  values: Record<string, number | null | undefined>,
  labels?: Record<string, string>,
): MetricSample[] {
  return Object.entries(values).flatMap(([name, value]) =>
    value == null
      ? []
      : [
          metric(
            `${prefix}_${name}`,
            `ABS ${prefix.replaceAll('_', ' ')} ${name.replaceAll('_', ' ')}.`,
            value,
            labels,
          ),
        ],
  );
}

export function addValue(values: Map<string, number>, key: string, value: number) {
  values.set(key, (values.get(key) ?? 0) + value);
}

export function timestamp(value: number | null | undefined) {
  return value == null ? undefined : value / 1000;
}
