import type { z } from 'zod';
import type {
  libraryWatchInputSchema,
  libraryWatchUpdateSchema,
  libraryWatchSchema,
  watchMoveSchema,
  watchProgressSchema,
  watchSessionSchema,
  watchUserStateSchema,
} from './library-watch.js';
export type LibraryWatchInput = z.input<typeof libraryWatchInputSchema>;
export type LibraryWatchUpdate = z.infer<typeof libraryWatchUpdateSchema>;
export type LibraryWatch = z.infer<typeof libraryWatchSchema>;
export type WatchMove = z.infer<typeof watchMoveSchema>;
export type WatchProgress = z.infer<typeof watchProgressSchema>;
export type WatchSession = z.infer<typeof watchSessionSchema>;
export type WatchUserState = z.infer<typeof watchUserStateSchema>;

export type RssEncodingSettings = z.infer<typeof import('./rss-proxy.js').rssEncodingOptionsSchema>;

export interface ScanSettings {
  scanMode?: 'manual' | 'on-boot' | 'on-reconnect' | 'interval' | undefined;
  scanIntervalMinutes?: number | undefined;
}
export interface ScanTarget {
  kind: 'conversion' | 'smart-list' | 'library-watch';
  id: string;
  serverId: string;
  scanMode: 'manual' | 'on-boot' | 'on-reconnect' | 'interval';
  scanIntervalMinutes: number;
  lastScanAt: string | null;
  requestVersion: number;
}

export type ScanSchedule = z.infer<typeof import('./scan-settings.js').scanSettingsSchema>;
