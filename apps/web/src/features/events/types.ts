import type { z } from 'zod';
import type { absEventResponseSchema } from '@abs-toolbox/contracts/api';

export type AbsEventRecord = z.infer<typeof absEventResponseSchema>;
