import type { AbsMetricSample } from './types.js';

export function statisticValue(sample: AbsMetricSample): string {
  const { name, value } = sample;
  if (name.endsWith('_info')) {
    return '—';
  }
  if (name.endsWith('_timestamp_seconds')) {
    const date = new Date(value * 1000);
    return Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleString();
  }
  if (name.endsWith('_ratio')) {
    return new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 }).format(
      value,
    );
  }
  if (name.endsWith('_bytes')) {
    const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
    const exponent =
      value > 0 ? Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1) : 0;
    return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value / 1024 ** Math.max(0, exponent))} ${units[Math.max(0, exponent)]}`;
  }
  if (name.endsWith('_seconds')) {
    const seconds = Math.round(value);
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    return [
      days ? `${days}d` : '',
      hours ? `${hours}h` : '',
      minutes ? `${minutes}m` : '',
      seconds % 60 || !seconds ? `${seconds % 60}s` : '',
    ]
      .filter(Boolean)
      .join(' ');
  }
  if (/_(enabled|locked|online|finished|hidden|supported)$/.test(name)) {
    return value ? 'Yes' : 'No';
  }
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
}

export function displayValue(sample: AbsMetricSample | undefined): string {
  return sample ? statisticValue(sample) : '—';
}
