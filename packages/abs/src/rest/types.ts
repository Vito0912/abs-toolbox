import type { createClient } from './generated/client/index.js';
import type { AudioSource } from '@abs-toolbox/automation/converter';
import type { z } from 'zod';
import type { libraryItemSummarySchema } from './schemas.js';

export type GeneratedClient = ReturnType<typeof createClient>;
export type AbsLibraryItemSummary = z.infer<typeof libraryItemSummarySchema>;

export interface AbsEncodeOptions {
  codec: 'aac' | 'opus' | 'copy';
  bitrateKbps: number;
  channels: 1 | 2;
}

export interface AbsAudioDetails {
  source: AudioSource;
  title: string;
  libraryId: string;
}

import type {
  metricsSessionSchema,
  metricsUserSchema,
  metricsListeningStatsSchema,
} from './metrics-schemas.js';
export type AbsMetricsSession = z.infer<typeof metricsSessionSchema>;
export type AbsMetricsUser = z.infer<typeof metricsUserSchema>;
export type AbsMetricsListeningStats = z.infer<typeof metricsListeningStatsSchema>;

export interface AbsItemReadObserver {
  revision(): Promise<number>;
  observe(item: unknown, revision: number): Promise<void>;
}
