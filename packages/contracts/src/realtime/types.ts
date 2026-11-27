import type { DomainEvent } from '../domain/types.js';

export type RealtimeRoom =
  | 'system'
  | 'jobs'
  | 'conversions'
  | 'smart-lists'
  | 'notifications'
  | `server:${string}`
  | `events:${string}`
  | `logs:${string}`;

export interface ToolboxServerEvents {
  'system.status': (status: { serverId: string; connected: boolean }) => void;
  'domain.event': (event: DomainEvent) => void;
  'event.raw': (event: {
    id: string;
    serverId: string;
    connectionKind: string;
    userId: string | null;
    eventName: string;
    audience: string | null;
    validation: string;
    payload: unknown;
    domainEvent: DomainEvent | null;
    receivedAt: string;
  }) => void;
  'abs.log': (log: {
    serverId: string;
    timestamp: string;
    source: string;
    message: string;
    levelName: string;
    level: number;
  }) => void;
}

export interface ToolboxClientEvents {
  'room.join': (room: RealtimeRoom, acknowledge: (allowed: boolean) => void) => void;
  'room.leave': (room: RealtimeRoom) => void;
}
