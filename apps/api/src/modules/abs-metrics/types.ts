import type { AbsMetricsSession } from '@abs-toolbox/abs/rest';
import type { z } from 'zod';
import type { absMetricsSettingsSchema } from '@abs-toolbox/contracts/api';

export type AbsMetricsSettings = z.infer<typeof absMetricsSettingsSchema> & { tokenHash: string };
export type MetricScope = 'server' | 'libraries' | 'profiles' | 'users' | 'activity';
export interface MetricSample {
  name: string;
  help: string;
  value: number;
  labels?: Record<string, string>;
}
export interface ServerMetricsSnapshot {
  groups: Partial<Record<MetricScope, MetricSample[]>>;
  groupLastSync: Partial<Record<MetricScope, number>>;
  lastSync: string | null;
  error: string | null;
  failedScopes: Set<MetricScope>;
  groupErrors: Partial<Record<MetricScope, string>>;
  cache: MetricsCollectionCache;
}

export interface PendingMetricsRefresh {
  scopes: Set<MetricScope>;
  readyAt: Map<MetricScope, number>;
  userIds: Map<MetricScope, Set<string> | null>;
}

export interface MetricsCollectionCache {
  userSessions: Map<string, AbsMetricsSession[]>;
  userErrors?: Map<string, string>;
  userProfileErrors?: Map<string, string>;
}
