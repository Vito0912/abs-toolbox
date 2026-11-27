import { LibraryStateService } from './modules/library-state/service.js';
import { SqliteLibraryStateRepository } from '@abs-toolbox/database';
import { AbsMetricsService } from './modules/abs-metrics/service.js';
import { AbsMetricsController } from './controllers/abs-metrics-controller.js';
import { registerAbsMetricsExport } from './controllers/routes/abs-metrics.js';
import { SqliteAbsMetricsRepository } from '@abs-toolbox/database';
import { ToolScanService } from './modules/system/scan-service.js';
import { SqliteToolScanRepository } from '@abs-toolbox/database';
import { RssProxyService } from './modules/rss-proxy/service.js';
import { RssProxyController } from './controllers/rss-proxy-controller.js';
import { registerRssDeliveryRoutes } from './controllers/routes/rss-proxy.js';
import { SqliteRssProxyRepository } from '@abs-toolbox/database';
import { LibraryWatchService } from './modules/library-watch/service.js';
import { LibraryWatchController } from './controllers/library-watch-controller.js';
import { SqliteLibraryWatchRepository } from '@abs-toolbox/database';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import Fastify from 'fastify';
import staticPlugin from '@fastify/static';
import { Server as SocketIoServer } from 'socket.io';
import {
  openDatabase,
  SqliteServerRepository,
  SqliteJobRepository,
  SqliteSmartListRepository,
  SqliteConversionRepository,
  SqliteUserProgressRepository,
  SqliteNotificationRepository,
  SqliteAbsUserRepository,
  SqliteAuthRepository,
  SqliteAbsEventRepository,
  EncryptedSecretRepository,
  parseMasterKey,
} from '@abs-toolbox/database';
import type {
  ToolboxClientEvents,
  ToolboxServerEvents,
  RealtimeRoom,
} from '@abs-toolbox/contracts/realtime';
import { ToolboxMetrics } from '@abs-toolbox/automation/observability';
import { InProcessDomainEventBus } from '@abs-toolbox/automation/events';
import { JobEngine } from '@abs-toolbox/automation/jobs';
import type { AppConfig } from './config/index.js';
import type { ToolboxApp } from './types.js';
import { AbsServerService } from './modules/abs/server-service.js';
import { SmartListService } from './modules/smart-lists/service.js';
import { ConverterService } from './modules/converter/service.js';
import { UserProgressService } from './modules/abs/progress-service.js';
import { PlaybackService } from './modules/abs/playback-service.js';
import { ServerController } from './controllers/server-controller.js';
import { ConverterController } from './controllers/converter-controller.js';
import { SmartListController } from './controllers/smart-list-controller.js';
import { registerApiRoutes } from './controllers/routes.js';
import { NotificationController } from './controllers/notification-controller.js';
import { NotificationService } from './modules/notifications/service.js';
import { AuthService } from './modules/auth/service.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { ReconciliationService } from './modules/system/reconciliation-service.js';
import { readYamlFile } from './config/yaml.js';
import { parseDeclarativeConfig } from './config/declarative-schema.js';
import { applyDeclarativeConfig } from './config/declarative.js';
import { registerConfigurationRoutes } from './config/routes.js';
export type { ToolboxApp } from './types.js';

const validRoom = (room: string): room is RealtimeRoom =>
  ['system', 'jobs', 'conversions', 'smart-lists', 'notifications'].includes(room) ||
  /^(server|events|logs):[A-Za-z0-9_-]+$/.test(room);

export async function createApp(config: AppConfig): Promise<ToolboxApp> {
  const fastify = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      serializers: { req: (request) => ({ method: request.method, remoteAddress: request.ip }) },
      redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers.set-cookie'],
    },
  });
  const database = await openDatabase(join(config.DATA_DIR, 'toolbox.sqlite'));
  let declarative;
  try {
    declarative = config.CONFIG_FILE
      ? parseDeclarativeConfig(readYamlFile(config.CONFIG_FILE))
      : null;
    if (declarative) await applyDeclarativeConfig(database, declarative, config.APP_MASTER_KEY);
  } catch (error) {
    await database.close();
    await fastify.close();
    throw error;
  }
  const serverRepository = new SqliteServerRepository(database.db);
  const jobRepository = new SqliteJobRepository(database.db);
  const smartListRepository = new SqliteSmartListRepository(database.db);
  const conversionRepository = new SqliteConversionRepository(database.db);
  const notificationRepository = new SqliteNotificationRepository(database.db);
  const absUserRepository = new SqliteAbsUserRepository(database.db);
  const auth = new AuthService(config, new SqliteAuthRepository(database.db));
  const events = new SqliteAbsEventRepository(database.db);
  const secrets = config.APP_MASTER_KEY
    ? new EncryptedSecretRepository(database.db, parseMasterKey(config.APP_MASTER_KEY))
    : null;
  const rssProxy = new RssProxyService(
    new SqliteRssProxyRepository(database.db),
    conversionRepository,
    secrets,
    config.APP_MASTER_KEY,
    config.PUBLIC_URL,
    (error) => fastify.log.warn({ error }, 'RSS audio cleanup failed'),
  );
  registerRssDeliveryRoutes(fastify, rssProxy);
  const metrics = new ToolboxMetrics();
  const bus = new InProcessDomainEventBus();
  let ready = true;
  const io = new SocketIoServer<ToolboxClientEvents, ToolboxServerEvents>(fastify.server, {
    path: '/socket.io',
    cors: { origin: false },
  });
  await registerAuthRoutes(fastify, io, auth, config.PUBLIC_URL);
  registerConfigurationRoutes(fastify, database, declarative, config.APP_MASTER_KEY);
  const serverService = new AbsServerService(
    database,
    serverRepository,
    config.APP_MASTER_KEY,
    bus,
    io,
    metrics,
    fastify.log,
    events,
    new Map(
      declarative?.servers.flatMap((server) =>
        server.capture ? [[server.id, server.capture] as const] : [],
      ),
    ),
  );
  const absMetrics = new AbsMetricsService(
    new SqliteAbsMetricsRepository(database.db),
    serverRepository,
    serverService,
    bus,
  );
  registerAbsMetricsExport(fastify, absMetrics);
  await absMetrics.start();
  const jobs = new JobEngine(jobRepository, 4, 60_000, (kind, status, seconds) => {
    metrics.jobsTotal.inc({ kind, status });
    metrics.jobDuration.observe({ kind, status }, seconds);
  });
  const watchRepository = new SqliteLibraryWatchRepository(database.db);
  const libraryState = new LibraryStateService(
    new SqliteLibraryStateRepository(database.db),
    serverService,
    jobs,
    bus,
  );
  serverService.setLibraryStateObserver((serverId) => libraryState.observer(serverId));
  const libraryWatch = new LibraryWatchService(
    watchRepository,
    serverService,
    jobs,
    libraryState,
    bus,
  );
  const smartLists = new SmartListService(smartListRepository, serverService, jobs, bus, metrics);
  const converter = new ConverterService(conversionRepository, serverService, jobs, bus, metrics);
  const reconciliation = new ReconciliationService(
    serverRepository,
    serverService,
    converter,
    jobs,
    bus,
  );
  const scans = new ToolScanService(
    new SqliteToolScanRepository(database.db),
    {
      isConnected: (serverId) => serverService.isConnected(serverId),
      conversions: (serverId, ids) => converter.scanPolicies(serverId, ids),
      smartLists: (serverId, ids, trigger) => smartLists.reconcileSelected(serverId, ids, trigger),
      libraryWatch: (ids) => libraryWatch.scanMany(ids),
    },
    jobs,
    bus,
  );
  const userProgress = new UserProgressService(new SqliteUserProgressRepository(database.db), bus);
  const playback = new PlaybackService(
    bus,
    async (serverId) => (await serverService.adminRestClient(serverId)).openSessions(),
    fastify.log,
  );
  const notifications = new NotificationService(
    notificationRepository,
    serverRepository,
    absUserRepository,
    smartListRepository,
    serverService,
    secrets,
    jobs,
    bus,
    metrics,
  );
  bus.subscribe('toolbox.conversion.succeeded', () =>
    metrics.conversions.inc({ status: 'succeeded' }),
  );
  bus.subscribe('toolbox.conversion.failed', () => metrics.conversions.inc({ status: 'failed' }));
  libraryWatch.start();
  libraryState.start();
  smartLists.start();
  converter.start();
  reconciliation.start();
  scans.start();
  userProgress.start();
  playback.start();
  notifications.start();
  jobs.start();
  await serverService.startStored();

  io.on('connection', (socket) => {
    const updateLogListener = (room: string) => {
      if (!room.startsWith('logs:')) {
        return;
      }
      const serverId = room.slice('logs:'.length);
      serverService.setLogListener(serverId, !!io.sockets.adapter.rooms.get(room)?.size);
    };

    metrics.browserSockets.inc();
    socket.on('disconnecting', () => {
      for (const room of socket.rooms) {
        if (room.startsWith('logs:')) {
          queueMicrotask(() => updateLogListener(room));
        }
      }
    });
    socket.on('disconnect', () => metrics.browserSockets.dec());
    socket.on('room.join', (room, acknowledge) => {
      if (typeof acknowledge !== 'function') {
        return;
      }
      if (typeof room !== 'string' || !validRoom(room)) {
        return acknowledge(false);
      }
      void Promise.resolve(socket.join(room)).then(() => {
        updateLogListener(room);
        acknowledge(true);
      });
    });
    socket.on('room.leave', (room) => {
      if (typeof room === 'string' && validRoom(room)) {
        void Promise.resolve(socket.leave(room)).then(() => updateLogListener(room));
      }
    });
  });

  fastify.get('/health/live', async () => ({ status: 'live' }));
  fastify.get('/metrics', async (_request, reply) => {
    if (!config.METRICS_ENABLED) {
      return reply.code(404).send({ error: 'Metrics disabled' });
    }
    metrics.setJobCounts(await jobRepository.countByStatus());
    return reply.type(metrics.contentType).send(await metrics.render());
  });
  fastify.get('/health/ready', async (_request, reply) => {
    if (!ready) {
      return reply.code(503).send({ status: 'not-ready' });
    }
    try {
      database.sqlite.prepare('SELECT 1').get();
      return { status: 'ready' };
    } catch {
      return reply.code(503).send({ status: 'not-ready' });
    }
  });

  registerApiRoutes(fastify, {
    absMetrics: new AbsMetricsController(absMetrics),
    rssProxy: new RssProxyController(rssProxy),
    libraryWatch: new LibraryWatchController(watchRepository, libraryWatch),
    servers: new ServerController(serverRepository, serverService),
    converter: new ConverterController(conversionRepository, converter),
    smartLists: new SmartListController(smartListRepository, smartLists),
    notifications: new NotificationController(notificationRepository, secrets),
    auth,
    jobs: jobRepository,
    events,
    isReady: () => ready,
  });

  const webDist = resolve(import.meta.dirname, '../../web/dist');
  if (existsSync(webDist)) {
    await fastify.register(staticPlugin, { root: webDist, prefix: '/' });
    fastify.setNotFoundHandler((request, reply) => {
      if (
        request.url.startsWith('/api/') ||
        request.url.startsWith('/health/') ||
        request.url.startsWith('/rss/')
      ) {
        return reply.code(404).send({ error: 'Not found' });
      }
      return reply.sendFile('index.html');
    });
  }

  fastify.addHook('onClose', async () => {
    ready = false;
    await absMetrics.stop();
    await rssProxy.close();
    await libraryState.stop();
    libraryWatch.stop();
    smartLists.stop();
    converter.stop();
    reconciliation.stop();
    scans.stop();
    userProgress.stop();
    playback.stop();
    notifications.stop();
    await jobs.stop();
    serverService.close();
    io.close();
    await database.close();
  });
  return { fastify, io, database, metrics };
}
