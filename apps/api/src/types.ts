import type Fastify from 'fastify';
import type { Server as SocketIoServer } from 'socket.io';
import type { DatabaseHandle } from '@abs-toolbox/database';
import type { ToolboxClientEvents, ToolboxServerEvents } from '@abs-toolbox/contracts/realtime';
import type { ToolboxMetrics } from '@abs-toolbox/automation/observability';

export interface ToolboxApp {
  fastify: ReturnType<typeof Fastify>;
  io: SocketIoServer<ToolboxClientEvents, ToolboxServerEvents>;
  database: DatabaseHandle;
  metrics: ToolboxMetrics;
}
