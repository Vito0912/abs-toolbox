import { absMetricsRoutes } from './routes/abs-metrics.js';
import { rssProxyRoutes } from './routes/rss-proxy.js';
import { libraryWatchRoutes } from './routes/library-watch.js';
import type { FastifyInstance } from 'fastify';
import { registerContractRoutes } from './contract-router.js';
import { apiContract } from '@abs-toolbox/contracts/api';
import type { ApiControllers } from './types.js';
import { systemRoutes } from './routes/system.js';
import { serversRoutes } from './routes/servers.js';
import { converterRoutes } from './routes/converter.js';
import { notificationsRoutes } from './routes/notifications.js';
import { smartListsRoutes } from './routes/smart-lists.js';

export function registerApiRoutes(app: FastifyInstance, controllers: ApiControllers): void {
  registerContractRoutes(app, apiContract, {
    ...systemRoutes(controllers),
    ...rssProxyRoutes(controllers),
    ...absMetricsRoutes(controllers),
    ...libraryWatchRoutes(controllers),
    ...serversRoutes(controllers),
    ...converterRoutes(controllers),
    ...notificationsRoutes(controllers),
    ...smartListsRoutes(controllers),
  });
}
