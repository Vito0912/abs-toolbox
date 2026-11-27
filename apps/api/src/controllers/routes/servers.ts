import type { RouterImplementation } from '../types.js';
import { apiContract } from '@abs-toolbox/contracts/api';
import type { ApiControllers } from '../types.js';
import { errorMessage } from './errors.js';

export function serversRoutes({ servers }: ApiControllers) {
  return {
    servers: async () => ({ status: 200, body: await servers.list() }),
    testServer: async ({ body }) => ({ status: 200, body: await servers.test(body) }),

    createServer: async ({ body }) => {
      if (!servers.configuredForSecrets()) {
        return {
          status: 503,
          body: { error: 'APP_MASTER_KEY must be configured before adding an ABS server' },
        };
      }

      try {
        return { status: 201, body: await servers.create(body) };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    updateServer: async ({ params, body }) => {
      if (!(await servers.exists(params.id))) {
        return { status: 404, body: { error: 'ABS server not found' } };
      }
      if (!servers.configuredForSecrets()) {
        return { status: 503, body: { error: 'APP_MASTER_KEY is required to edit a server' } };
      }

      try {
        const updated = await servers.update(params.id, body);
        return updated
          ? { status: 200, body: updated }
          : { status: 404, body: { error: 'ABS server not found' } };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    serverLibraries: async ({ params }) => {
      try {
        return { status: 200, body: await servers.libraries(params.id) };
      } catch {
        return { status: 404, body: { error: 'Server or libraries unavailable' } };
      }
    },

    searchLibraryBooks: async ({ params, query }) => {
      try {
        return {
          status: 200,
          body: await servers.searchBooks(params.serverId, params.libraryId, query.q),
        };
      } catch {
        return { status: 404, body: { error: 'Library search unavailable' } };
      }
    },

    libraryFilterData: async ({ params }) => {
      try {
        return { status: 200, body: await servers.filterData(params.serverId, params.libraryId) };
      } catch {
        return { status: 404, body: { error: 'Library filter data unavailable' } };
      }
    },

    serverUsers: async ({ params }) => {
      try {
        return { status: 200, body: await servers.users(params.id) };
      } catch {
        return { status: 404, body: { error: 'ABS server or users unavailable' } };
      }
    },

    userCapture: async ({ params, body }) => {
      if (!(await servers.exists(params.id))) {
        return { status: 404, body: { error: 'ABS server not found' } };
      }

      try {
        return { status: 200, body: await servers.capture(params.id, body) };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    getUserCapture: async ({ params }) => {
      if (!(await servers.exists(params.id))) {
        return { status: 404, body: { error: 'ABS server not found' } };
      }

      return { status: 200, body: await servers.captureSettings(params.id) };
    },
  } satisfies Partial<RouterImplementation<typeof apiContract>>;
}
