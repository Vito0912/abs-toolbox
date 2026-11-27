import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { io } from 'socket.io-client';
import type { RealtimeRoom } from '@abs-toolbox/contracts/realtime';
import type { RealtimeContextValue, RealtimeProviderProps } from './types.js';
const RealtimeContext = createContext<RealtimeContextValue | null>(null);

export function RealtimeProvider({ children }: RealtimeProviderProps) {
  const queryClient = useQueryClient();
  const socket = useMemo(() => io({ path: '/socket.io', autoConnect: false }), []);
  const rooms = useRef(new Map<RealtimeRoom, number>());
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    const onConnect = () => {
      setConnected(true);
      for (const room of rooms.current.keys()) {
        socket.emit('room.join', room, () => {});
      }
      void queryClient.invalidateQueries();
    };
    const onDisconnect = () => setConnected(false);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.connect();
    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.disconnect();
    };
  }, [queryClient, socket]);
  const subscribe = useCallback(
    (room: RealtimeRoom) => {
      const count = rooms.current.get(room) ?? 0;
      rooms.current.set(room, count + 1);
      if (count === 0 && socket.connected) {
        socket.emit('room.join', room, () => {});
      }
      return () => {
        const next = (rooms.current.get(room) ?? 1) - 1;
        if (next > 0) {
          rooms.current.set(room, next);
        } else {
          rooms.current.delete(room);
          if (socket.connected) {
            socket.emit('room.leave', room);
          }
        }
      };
    },
    [socket],
  );
  return (
    <RealtimeContext.Provider value={{ socket, connected, subscribe }}>
      {children}
    </RealtimeContext.Provider>
  );
}

export function useRealtime() {
  const context = useContext(RealtimeContext);
  if (!context) {
    throw new Error('RealtimeProvider is missing');
  }
  return context;
}
