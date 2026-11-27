import type { z } from 'zod';
import type { absMetricSampleSchema, absMetricsDataSchema } from '@abs-toolbox/contracts/api';

export type AbsMetricSample = z.infer<typeof absMetricSampleSchema>;
export type AbsServerStatistics = z.infer<typeof absMetricsDataSchema>['servers'][number];
export type LiveValues = Record<string, AbsMetricSample | undefined>;
export interface StatisticsProps {
  server: AbsServerStatistics;
}
export interface LiveLibrary {
  id: string;
  name: string;
  values: LiveValues;
  largest: RankedItem[];
  longest: RankedItem[];
}
export interface RankedItem {
  id: string;
  title: string;
  value: AbsMetricSample;
}
export interface LiveUser {
  id: string;
  name: string;
  values: LiveValues;
}
export interface LiveSession {
  id: string;
  userId: string;
  username: string;
  title: string;
  library: string;
  client: string;
  device: string;
  platform: string;
  values: LiveValues;
}
export interface LiveItem {
  id: string;
  title: string;
  subtitle: string;
  values: LiveValues;
}
export interface LiveModel {
  totals: LiveValues;
  libraries: LiveLibrary[];
  users: LiveUser[];
  sessions: LiveSession[];
  items: LiveItem[];
}
export interface LiveSummaryProps {
  values: LiveValues;
  fields: Array<{ key: string; label: string }>;
}
export interface SessionListProps {
  sessions: LiveSession[];
  available: boolean;
  failed: boolean;
}
export interface LibraryListProps {
  libraries: LiveLibrary[];
}
export interface RankedListProps {
  title: string;
  items: RankedItem[];
  valueLabel: string;
}
