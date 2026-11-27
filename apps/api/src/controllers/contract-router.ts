import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { AppRouter } from '@ts-rest/core';
import type { RouterImplementation, ContractHandler } from './types.js';

export function registerContractRoutes<T extends AppRouter>(
  app: FastifyInstance,
  contract: T,
  handlers: RouterImplementation<T>,
): void {
  for (const name of Object.keys(contract) as (keyof T)[]) {
    const route = contract[name];
    if (!route || !('method' in route) || typeof route.method !== 'string') {
      throw new Error('Expected a flat API contract');
    }
    const handler = handlers[name] as unknown as ContractHandler;
    app.route({
      method: route.method,
      url: route.path,
      handler: async (request, reply) => {
        const schema = z.object({
          params: route.pathParams instanceof z.ZodType ? route.pathParams : z.unknown(),
          query: route.query instanceof z.ZodType ? route.query : z.unknown(),
          body: 'body' in route && route.body instanceof z.ZodType ? route.body : z.unknown(),
        });
        const parsed = schema.safeParse({
          params: request.params,
          query: request.query,
          body: request.body,
        });
        if (!parsed.success) {
          return reply.code(400).send({
            error: 'Invalid request',
            issues: parsed.error.issues.map((issue) => ({
              path: issue.path,
              message: issue.message,
            })),
          });
        }
        const result = await handler({ ...parsed.data, request });
        const responses: Record<number, unknown> = route.responses;
        const response = responses[result.status];
        const body = response instanceof z.ZodType ? response.parse(result.body) : result.body;
        if (result.headers) {
          reply.headers(result.headers);
        }
        return reply.code(result.status).send(body);
      },
    });
  }
}
