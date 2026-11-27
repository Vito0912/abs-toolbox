import type { z } from 'zod';
import type { configSchema } from './index.js';

export type AppConfig = z.infer<typeof configSchema>;
