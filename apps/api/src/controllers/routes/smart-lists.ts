import type { RouterImplementation } from '../types.js';
import { apiContract } from '@abs-toolbox/contracts/api';
import type { ApiControllers } from '../types.js';
import { errorMessage } from './errors.js';

export function smartListsRoutes({ smartLists }: ApiControllers) {
  return {
    deleteSmartList: async ({ params }) => {
      try {
        return (await smartLists.delete(params.id))
          ? { status: 204, body: undefined }
          : { status: 404, body: { error: 'Smart Collection not found' } };
      } catch (error) {
        return { status: 409, body: { error: errorMessage(error) } };
      }
    },
    smartLists: async () => ({ status: 200, body: await smartLists.list() }),

    createSmartList: async ({ body }) => {
      try {
        return { status: 201, body: await smartLists.create(body) };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    updateSmartList: async ({ params, body }) => {
      try {
        const list = await smartLists.update(params.id, body);
        return list
          ? { status: 200, body: list }
          : { status: 404, body: { error: 'Smart Collection not found' } };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    smartListHistory: async ({ params }) => ({
      status: 200,
      body: await smartLists.history(params.id),
    }),

    previewSmartList: async ({ body }) => {
      try {
        return { status: 200, body: await smartLists.preview(body) };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    reconcileSmartList: async ({ params }) => {
      if (!(await smartLists.reconcile(params.id))) {
        return { status: 404, body: { error: 'Smart List not found' } };
      }

      return { status: 202, body: { queued: true } };
    },
  } satisfies Partial<RouterImplementation<typeof apiContract>>;
}
