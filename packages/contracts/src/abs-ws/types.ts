import type { z } from 'zod';
import type { absEventRegistry } from './index.js';

export type AbsEventAudience = 'socket' | 'user' | 'admin' | 'authenticated' | 'library-access';
export type CanonicalConnection = 'admin' | 'user';
export type KnownAbsEventName = keyof typeof absEventRegistry;
export type AbsConnectionIdentity = { kind: 'admin' | 'user'; userId: string };

export interface AbsEventEnvelope {
  id: string;
  serverId: string;
  connection: AbsConnectionIdentity;
  eventName: string;
  receivedAt: Date;
  validation: 'valid' | 'invalid' | 'unknown';
  audience: AbsEventAudience | null;
  payload: unknown;
  issues?: string[];
}

export type PayloadFieldNames<T extends string> = T extends `${infer First} ${infer Rest}`
  ? First | PayloadFieldNames<Rest>
  : T;

export interface AbsEventDefinition {
  audience: AbsEventAudience;
  canonicalConnection: CanonicalConnection;
  schema: z.ZodType;
}
