import { describe, expect, it } from 'vitest';
import { rssFeedInputSchema, rssEncodingOptionsSchema } from './rss-proxy.js';
import { conversionProfileInputSchema } from './index.js';
const feed = { name: 'Feed', sourceUrl: 'https://example.com/feed', profileId: 'output' };
const profile = { name: 'Opus', codec: 'opus', channels: 1, bitrateKbps: 48, embedMetadata: false };
describe('RSS settings boundary', () => {
  it('accepts authentication headers and rejects invalid or transport headers', () => {
    expect(
      rssFeedInputSchema.safeParse({
        ...feed,
        headerName: 'Authorization',
        headerValue: 'Bearer secret',
      }).success,
    ).toBe(true);
    for (const value of [
      { headerName: 'Authorization' },
      { headerValue: 'secret' },
      { headerName: 'Authorization', headerValue: 'secret\r\nInjected: yes' },
      ...['Host', 'Connection', 'Content-Length', 'Transfer-Encoding', 'Range'].map(
        (headerName) => ({ headerName, headerValue: 'value' }),
      ),
    ])
      expect(rssFeedInputSchema.safeParse({ ...feed, ...value }).success).toBe(false);
  });
  it('defaults to M4B', () => {
    expect(rssEncodingOptionsSchema.parse({}).container).toBe('m4b');
  });
  it('validates codec/container combinations and Opus options', () => {
    expect(
      conversionProfileInputSchema.safeParse({
        ...profile,
        rssEncoding: { container: 'webm', frameDurationMs: 60, vbr: false },
      }).success,
    ).toBe(true);
    expect(
      conversionProfileInputSchema.safeParse({ ...profile, rssEncoding: { container: 'adts' } })
        .success,
    ).toBe(false);
    expect(
      conversionProfileInputSchema.safeParse({ ...profile, rssEncoding: { frameDurationMs: 7 } })
        .success,
    ).toBe(false);
  });
});
