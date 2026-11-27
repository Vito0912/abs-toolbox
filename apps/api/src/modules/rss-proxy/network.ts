import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { IncomingMessage } from 'node:http';
import ipaddr from 'ipaddr.js';

const finalUrls = new WeakMap<IncomingMessage, string>();

export function isPublicAddress(address: string): boolean {
  try {
    return ipaddr.process(address).range() === 'unicast';
  } catch {
    return false;
  }
}

export async function validateProxyUrl(value: string): Promise<URL> {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new Error('Use an HTTP(S) URL without credentials or fragment');
  }
  const addresses = await lookup(url.hostname.replace(/^\[|\]$/g, ''), { all: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new Error('RSS proxy destinations must resolve to public IP addresses');
  }
  return url;
}

export async function openProxySource(
  value: string,
  headers: Record<string, string> = {},
  credentialOrigin = new URL(value).origin,
  redirects = 0,
): Promise<IncomingMessage> {
  const url = await validateProxyUrl(value);
  const addresses = await lookup(url.hostname.replace(/^\[|\]$/g, ''), { all: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new Error('RSS proxy destination changed to a restricted address');
  }
  const target = addresses[0]!;
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(
      url,
      {
        agent: false,
        family: target.family,
        headers: {
          'User-Agent': 'Audiobookshelf-Toolbox-RSS-Proxy',
          'Accept-Encoding': 'identity',
          ...(url.origin === credentialOrigin ? headers : {}),
        },
        lookup: (_hostname, _options, callback) => callback(null, target.address, target.family),
      },
      resolve,
    );
    request.setTimeout(30_000, () => request.destroy(new Error('Source timed out')));
    request.on('error', () => reject(new Error('Source request failed')));
    request.end();
  });
  if ([301, 302, 303, 307, 308].includes(response.statusCode ?? 0)) {
    response.destroy();
    if (redirects >= 5 || !response.headers.location) throw new Error('Too many source redirects');
    return openProxySource(
      new URL(response.headers.location, url).href,
      headers,
      credentialOrigin,
      redirects + 1,
    );
  }
  if (response.statusCode !== 200 || response.headers['content-encoding']) {
    response.destroy();
    throw new Error('Source must return an uncompressed successful response');
  }
  const deadline = setTimeout(() => response.destroy(new Error('Source timed out')), 5 * 60_000);
  response.once('close', () => clearTimeout(deadline));
  finalUrls.set(response, url.href);
  return response;
}

export async function readProxyFeed(
  value: string,
  headers: Record<string, string> = {},
): Promise<{ xml: string; url: string }> {
  const response = await openProxySource(value, headers);
  const buffers: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of response) {
      const buffer = Buffer.from(chunk);
      size += buffer.length;
      if (size > 5 * 1024 * 1024) throw new Error('Feed exceeds 5 MiB');
      buffers.push(buffer);
    }
    return { xml: Buffer.concat(buffers).toString('utf8'), url: finalUrls.get(response) ?? value };
  } finally {
    response.destroy();
  }
}
