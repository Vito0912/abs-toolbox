import type { z } from 'zod';
import type { rssFeedEditSchema, conversionProfileSchema } from '@abs-toolbox/contracts/api';

export type EditableRssFeed = z.infer<typeof rssFeedEditSchema>;
export interface RssFeedEditorProps {
  feed?: EditableRssFeed | undefined;
  profiles: z.infer<typeof conversionProfileSchema>[];
  onSaved(): void;
  onCancel(): void;
}
