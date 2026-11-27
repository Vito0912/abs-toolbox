import type { z } from 'zod';
import type { rssFeedInputSchema, rssFeedUpdateSchema } from '@abs-toolbox/contracts/api';

export type RssFeedInput = z.infer<typeof rssFeedInputSchema>;

export interface CachedAudio {
  path: string;
  mime: string;
  size: number;
}

export type RssFeedUpdateInput = z.infer<typeof rssFeedUpdateSchema>;
export interface AudioLease extends CachedAudio {
  release(): Promise<void>;
}
export interface AudioCacheEntry extends CachedAudio {
  key: string;
  feedId: string;
  days: number;
  expiresAt: number;
  users: number;
  retired: boolean;
  timer?: ReturnType<typeof setTimeout>;
}
