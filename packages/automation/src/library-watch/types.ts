import type { z } from 'zod';
import type { watchBookSchema } from './index.js';
export type WatchBook = z.infer<typeof watchBookSchema>;
export interface BookMoveMatch {
  source: WatchBook;
  target: WatchBook;
}
