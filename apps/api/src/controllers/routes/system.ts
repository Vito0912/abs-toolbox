import { routeAbsPacket } from '@abs-toolbox/contracts/abs-ws';
import { normalizeAbsEvent } from '@abs-toolbox/abs/connector';
import type { RouterImplementation } from '../types.js';
import { apiContract } from '@abs-toolbox/contracts/api';
import { domainEventSchema } from '@abs-toolbox/contracts/domain';
import type { ApiControllers } from '../types.js';

export function systemRoutes({ auth, isReady, servers, jobs, events }: ApiControllers) {
  return {
    me: async ({ request }) => {
      const principal = await auth.principal(request.cookies.toolbox_session);
      if (!principal) {
        throw new Error('Authentication required');
      }

      return {
        status: 200,
        body: { id: principal.id, displayName: principal.displayName, authMode: auth.mode },
      };
    },

    systemStatus: async () => ({
      status: 200,
      body: {
        ready: isReady(),
        authMode: auth.mode,
        servers: await servers.status(),
      },
    }),

    jobs: async () => ({ status: 200, body: await jobs.listRecent() }),
    events: async ({ query }) => ({
      status: 200,
      body: (await events.recent(query.serverId)).map((event) => {
        const envelope =
          (event.userId || event.connectionKind === 'admin') &&
          (event.connectionKind === 'admin' || event.connectionKind === 'user')
            ? routeAbsPacket(
                event.serverId,
                { kind: event.connectionKind, userId: event.userId ?? 'admin' },
                event.eventName,
                event.payload,
              )
            : null;
        const normalized = envelope
          ? normalizeAbsEvent({ ...envelope, id: event.id, receivedAt: new Date(event.receivedAt) })
          : null;
        return {
          ...event,
          audience: envelope?.audience ?? event.audience,
          validation: envelope?.validation ?? event.validation,
          domainEvent: normalized ?? domainEventSchema.safeParse(event.domainEvent).data ?? null,
        };
      }),
    }),
  } satisfies Partial<RouterImplementation<typeof apiContract>>;
}
