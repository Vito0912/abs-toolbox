import type { RouterImplementation } from '../types.js';
import { apiContract } from '@abs-toolbox/contracts/api';
import type { ApiControllers } from '../types.js';
import { errorMessage } from './errors.js';

export function libraryWatchRoutes({ libraryWatch }: ApiControllers) {
  return {
    libraryWatches: async () => ({ status: 200, body: await libraryWatch.list() }),
    libraryWatchHistory: async ({ params }) => ({
      status: 200,
      body: await libraryWatch.history(params.id),
    }),
    createLibraryWatch: async ({ body }) => {
      try {
        return { status: 201, body: await libraryWatch.create(body) };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },
    updateLibraryWatch: async ({ params, body }) => {
      try {
        const watcher = await libraryWatch.update(params.id, body);
        return watcher
          ? { status: 200, body: watcher }
          : { status: 404, body: { error: 'Library watcher not found' } };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },
    deleteLibraryWatch: async ({ params }) => {
      try {
        return (await libraryWatch.delete(params.id))
          ? { status: 204, body: undefined }
          : { status: 404, body: { error: 'Library watcher not found' } };
      } catch (error) {
        return { status: 409, body: { error: errorMessage(error) } };
      }
    },
    scanLibraryWatch: async ({ params }) => {
      try {
        await libraryWatch.scan(params.id);
        return { status: 202, body: { queued: true } };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },
  } satisfies Partial<RouterImplementation<typeof apiContract>>;
}
