import type { Socket } from 'socket.io-client';
import type { ReactNode } from 'react';
import type {
  ToolboxClientEvents,
  ToolboxServerEvents,
  RealtimeRoom,
} from '@abs-toolbox/contracts/realtime';

export type ToolboxSocket = Socket<ToolboxServerEvents, ToolboxClientEvents>;
export interface RealtimeContextValue {
  socket: ToolboxSocket;
  connected: boolean;
  subscribe: (room: RealtimeRoom) => () => void;
}

export interface RealtimeProviderProps {
  children: ReactNode;
}
