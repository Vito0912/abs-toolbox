import type { AbsConnectionIdentity, AbsEventEnvelope } from '@abs-toolbox/contracts/abs-ws';

export interface AbsConnectionCallbacks {
  onEnvelope?(event: AbsEventEnvelope): Promise<void> | void;
  onAuthenticated?(identity: AbsConnectionIdentity, reconnect: boolean): Promise<void> | void;
  onDisconnected?(identity: AbsConnectionIdentity): Promise<void> | void;
  onError?(error: unknown): void;
  onLog?(log: AbsLogMessage): Promise<void> | void;
}

export interface AbsLogMessage {
  timestamp: string;
  source: string;
  message: string;
  levelName: string;
  level: number;
}
