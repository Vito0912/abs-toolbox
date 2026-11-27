import type { z } from 'zod';
import type { libraryStateItemSchema } from './library-state-schemas.js';
export type LibraryStateItem = z.infer<typeof libraryStateItemSchema>;
export interface LibraryStateLibrary {
  id: string;
  name: string;
}
