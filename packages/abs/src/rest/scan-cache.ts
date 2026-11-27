import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';

const batches = new AsyncLocalStorage<Map<string, Promise<unknown>>>();

export function withAbsScanCache<T>(run: () => Promise<T>): Promise<T> {
  return batches.run(new Map(), run);
}

export function withoutAbsScanCache<T>(run: () => Promise<T>): Promise<T> {
  return batches.exit(run);
}

export function hasAbsScanCache(): boolean {
  return !!batches.getStore();
}

export function memoizeAbsScanRead<T>(key: string, read: () => Promise<T>): Promise<T> {
  const batch = batches.getStore();
  if (!batch) return read();
  let pending = batch.get(key);
  if (!pending) {
    pending = read().catch((error: unknown) => {
      batch.delete(key);
      throw error;
    });
    batch.set(key, pending);
  }
  return pending as Promise<T>;
}

export async function scanFetch(
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1],
): Promise<Response> {
  const request = input instanceof Request && init === undefined ? input : new Request(input, init);
  const url = new URL(request.url);
  if (
    request.method !== 'GET' ||
    !/^\/api\/libraries(?:\/[^/]+\/(?:items|filterdata))?\/?$/.test(url.pathname) ||
    !hasAbsScanCache()
  ) {
    return fetch(request);
  }
  const identity = createHash('sha256')
    .update(request.headers.get('authorization') ?? '')
    .digest('hex');
  const result = await memoizeAbsScanRead(`http:${identity}:${url.href}`, async () => {
    const response = await fetch(request);
    if (!response.ok) throw new Error(`ABS inventory request failed (${response.status})`);
    return {
      body: await response.arrayBuffer(),
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    };
  });
  return new Response(result.body.slice(0), result);
}
