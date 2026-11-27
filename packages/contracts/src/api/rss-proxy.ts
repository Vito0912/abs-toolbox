import { initContract } from '@ts-rest/core';
import { z } from 'zod';

export const rssEncodingOptionsSchema = z
  .object({
    container: z.enum(['auto', 'm4b', 'm4a', 'ogg', 'webm', 'matroska', 'adts']).default('m4b'),
    frameDurationMs: z
      .union([
        z.literal(2.5),
        z.literal(5),
        z.literal(10),
        z.literal(20),
        z.literal(40),
        z.literal(60),
        z.literal(80),
        z.literal(100),
        z.literal(120),
      ])
      .default(20),
    vbr: z.boolean().default(true),
  })
  .strict();

export function rssContainerCompatible(codec: string, container: string): boolean {
  return (
    codec === 'copy' ||
    ['auto', 'm4b', 'm4a', 'matroska'].includes(container) ||
    (codec === 'opus' && ['ogg', 'webm'].includes(container)) ||
    (codec === 'aac' && container === 'adts')
  );
}

export const rssFeedInputSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    sourceUrl: z
      .string()
      .url()
      .max(8192)
      .refine((value) => {
        const url = new URL(value);
        return (
          ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && !url.hash
        );
      }, 'Use an HTTP(S) URL without user credentials or fragment'),
    profileId: z.string().min(1),
    cacheDays: z.number().int().min(0).max(365).default(0),
    headerName: z
      .string()
      .trim()
      .max(200)
      .regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]*$/)
      .optional(),
    headerValue: z
      .string()
      .max(8192)
      .refine((value) => !/[\r\n\x00]/.test(value), 'Header values cannot contain line breaks')
      .optional(),
  })
  .strict()
  .refine(
    (input) => Boolean(input.headerName) === Boolean(input.headerValue),
    'Provide both header name and value',
  )
  .refine(
    (input) =>
      !input.headerName ||
      ![
        'host',
        'connection',
        'content-length',
        'transfer-encoding',
        'accept-encoding',
        'range',
        'upgrade',
        'te',
        'trailer',
        'proxy-authorization',
        'proxy-connection',
      ].includes(input.headerName.toLowerCase()),
    'This header is managed by the proxy',
  );
export const rssFeedUpdateSchema = z
  .object({
    ...rssFeedInputSchema.shape,
    keepExistingHeader: z.boolean().default(false),
    sourceUrl: rssFeedInputSchema.shape.sourceUrl.optional(),
  })
  .strict()
  .superRefine((input, context) => {
    const draft = { ...input };
    Reflect.deleteProperty(draft, 'keepExistingHeader');
    const checked = rssFeedInputSchema.safeParse({
      ...draft,
      sourceUrl: input.sourceUrl ?? 'https://saved.example/feed',
    });
    if (!checked.success)
      for (const issue of checked.error.issues)
        context.addIssue({ code: 'custom', path: issue.path, message: issue.message });
  })
  .refine(
    (input) => !input.keepExistingHeader || (!input.headerName && !input.headerValue),
    'Do not combine saved headers with replacement headers',
  );
export const rssFeedSchema = z.object({
  id: z.string(),
  name: z.string(),
  profileId: z.string(),
  cacheDays: z.number().int().nonnegative().default(0),
  subscriptionUrl: z.string(),
});
export const rssFeedEditSchema = rssFeedSchema.extend({
  sourceConfigured: z.boolean(),
  headerNames: z.array(z.string()),
});
export const rssProxyStateSchema = z.object({
  enabled: z.boolean(),
  configured: z.boolean(),
  feeds: z.array(rssFeedSchema),
});
const contract = initContract();
export const rssProxyContract = contract.router({
  rssProxyState: { method: 'GET', path: '/api/proxy/rss', responses: { 200: rssProxyStateSchema } },
  setRssProxyEnabled: {
    method: 'PUT',
    path: '/api/proxy/rss',
    body: z.object({ enabled: z.boolean() }).strict(),
    responses: { 200: rssProxyStateSchema, 422: z.object({ error: z.string() }) },
  },
  createRssFeed: {
    method: 'POST',
    path: '/api/proxy/rss/feeds',
    body: rssFeedInputSchema,
    responses: { 201: rssFeedSchema, 422: z.object({ error: z.string() }) },
  },
  rssFeedDetails: {
    method: 'GET',
    path: '/api/proxy/rss/feeds/:id',
    responses: { 200: rssFeedEditSchema, 404: z.object({ error: z.string() }) },
  },
  updateRssFeed: {
    method: 'PUT',
    path: '/api/proxy/rss/feeds/:id',
    body: rssFeedUpdateSchema,
    responses: {
      200: rssFeedSchema,
      404: z.object({ error: z.string() }),
      422: z.object({ error: z.string() }),
    },
  },
  deleteRssFeed: {
    method: 'DELETE',
    path: '/api/proxy/rss/feeds/:id',
    body: contract.noBody(),
    responses: { 204: contract.noBody(), 404: z.object({ error: z.string() }) },
  },
});
