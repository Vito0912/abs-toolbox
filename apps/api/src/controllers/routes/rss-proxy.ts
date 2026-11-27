import { createReadStream } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import type { RouterImplementation } from '../types.js';
import { apiContract } from '@abs-toolbox/contracts/api';
import type { ApiControllers } from '../types.js';
import { rssAudioQuerySchema } from '../../modules/rss-proxy/service.js';
import type { RssProxyService } from '../../modules/rss-proxy/service.js';

export function rssProxyRoutes({ rssProxy }: ApiControllers) {
  return {
    rssProxyState: async () => ({ status: 200, body: await rssProxy.state() }),
    setRssProxyEnabled: async ({ body }) => {
      try {
        return { status: 200, body: await rssProxy.setEnabled(body.enabled) };
      } catch {
        return { status: 422, body: { error: 'RSS proxy requires APP_MASTER_KEY' } };
      }
    },
    createRssFeed: async ({ body }) => {
      try {
        return { status: 201, body: await rssProxy.create(body) };
      } catch {
        return {
          status: 422,
          body: {
            error:
              'Unable to register feed. Check the public source URL, output profile and master key.',
          },
        };
      }
    },
    rssFeedDetails: async ({ params }) => {
      const feed = await rssProxy.details(params.id);
      return feed
        ? { status: 200, headers: { 'Cache-Control': 'no-store' }, body: feed }
        : { status: 404, body: { error: 'Feed not found' } };
    },
    updateRssFeed: async ({ params, body }) => {
      try {
        const feed = await rssProxy.update(params.id, body);
        return feed
          ? { status: 200, body: feed }
          : { status: 404, body: { error: 'Feed not found' } };
      } catch {
        return {
          status: 422,
          body: {
            error:
              'Unable to update feed. Check the source URL, output profile and cache duration.',
          },
        };
      }
    },
    deleteRssFeed: async ({ params }) =>
      (await rssProxy.delete(params.id))
        ? { status: 204, body: undefined }
        : { status: 404, body: { error: 'Feed not found' } },
  } satisfies Partial<RouterImplementation<typeof apiContract>>;
}

export function registerRssDeliveryRoutes(app: FastifyInstance, service: RssProxyService) {
  app.get<{ Params: { token: string } }>('/rss/:token/feed.xml', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store').header('Referrer-Policy', 'no-referrer');
    try {
      const xml = await service.feed(request.params.token);
      return xml === null
        ? reply.code(404).send({ error: 'Feed not found' })
        : reply.type('application/rss+xml; charset=utf-8').send(xml);
    } catch {
      return reply.code(502).send({ error: 'Feed unavailable' });
    }
  });
  app.get<{ Params: { token: string } }>('/rss/:token/audio', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store').header('Referrer-Policy', 'no-referrer');
    const query = rssAudioQuerySchema.safeParse(request.query);
    if (!query.success) {
      return reply.code(400).send({ error: 'Invalid enclosure' });
    }
    let lease: Awaited<ReturnType<RssProxyService['audio']>> = null;
    try {
      const audio = await service.audio(request.params.token, query.data.source);
      if (!audio) {
        return reply.code(404).send({ error: 'Audio not found' });
      }
      lease = audio;
      if (reply.raw.destroyed) {
        await audio.release();
        return reply;
      }
      const range = request.headers.range;
      let start = 0;
      let end = audio.size - 1;
      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (!match || (!match[1] && !match[2])) {
          await audio.release();
          return reply.code(416).header('Content-Range', `bytes */${audio.size}`).send();
        }
        start = match[1] ? Number(match[1]) : Math.max(0, audio.size - Number(match[2]));
        end = match[1] && match[2] ? Math.min(Number(match[2]), end) : end;
        if (
          !Number.isSafeInteger(start) ||
          !Number.isSafeInteger(end) ||
          start > end ||
          start >= audio.size
        ) {
          await audio.release();
          return reply.code(416).header('Content-Range', `bytes */${audio.size}`).send();
        }
        reply.code(206).header('Content-Range', `bytes ${start}-${end}/${audio.size}`);
      }
      const stream = createReadStream(audio.path, { start, end });
      stream.once('close', () => {
        void audio.release().catch((error) => app.log.warn({ error }, 'RSS audio cleanup failed'));
      });
      reply.raw.once('close', () => stream.destroy());
      lease = null;
      return reply
        .header('Accept-Ranges', 'bytes')
        .header('Content-Length', end - start + 1)
        .type(audio.mime)
        .send(stream);
    } catch {
      await lease?.release();
      return reply.code(502).send({ error: 'Audio unavailable' });
    }
  });
}
