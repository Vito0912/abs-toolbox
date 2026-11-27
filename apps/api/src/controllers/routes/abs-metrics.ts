import type { FastifyInstance } from 'fastify';
import type { apiContract } from '@abs-toolbox/contracts/api';
import type { ApiControllers, RouterImplementation } from '../types.js';
import type { AbsMetricsService } from '../../modules/abs-metrics/service.js';

export function absMetricsRoutes({ absMetrics }: ApiControllers) {
  return {
    absMetricsData: async ({ query }) => ({
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      body: await absMetrics.data(query.serverId, query.userId),
    }),
    absMetricsState: async () => ({ status: 200, body: await absMetrics.state() }),
    saveAbsMetricsSettings: async ({ body }) => {
      try {
        return { status: 200, body: await absMetrics.save(body) };
      } catch {
        return {
          status: 422,
          body: {
            error:
              'Unable to save metrics settings. Enabling requires a scrape token of at least 16 characters.',
          },
        };
      }
    },
    syncAbsMetrics: async () => ({ status: 202, body: { queued: await absMetrics.sync() } }),
  } satisfies Partial<RouterImplementation<typeof apiContract>>;
}

export function registerAbsMetricsExport(app: FastifyInstance, service: AbsMetricsService) {
  app.get('/proxy/metrics/export', async (request, reply) => {
    const result = await service.export(request.headers.authorization);
    reply.header('Cache-Control', 'no-store');
    if (result.status === 401) {
      reply.header('WWW-Authenticate', 'Bearer');
    }
    return reply
      .code(result.status)
      .type('text/plain; version=0.0.4; charset=utf-8')
      .send(result.body);
  });
}
