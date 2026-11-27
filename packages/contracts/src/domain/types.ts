import type { z } from 'zod';
import type { normalizedLibraryItemSchema, domainEventSchema } from './index.js';

export type Brand<T, Name extends string> = T & { readonly __brand: Name };
export type AbsServerId = Brand<string, 'AbsServerId'>;
export type AbsUserId = Brand<string, 'AbsUserId'>;
export type AbsLibraryId = Brand<string, 'AbsLibraryId'>;
export type AbsLibraryItemId = Brand<string, 'AbsLibraryItemId'>;
export type JobId = Brand<string, 'JobId'>;
export type SmartListId = Brand<string, 'SmartListId'>;
export type NormalizedLibraryItem = z.infer<typeof normalizedLibraryItemSchema>;
export type DomainEvent = z.infer<typeof domainEventSchema>;
