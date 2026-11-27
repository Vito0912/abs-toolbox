import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { isPublicAddress, validateProxyUrl } from './network.js';
const mocks = vi.hoisted(() => ({ lookup: vi.fn(), request: vi.fn() }));
vi.mock('node:dns/promises', () => ({ lookup: mocks.lookup }));
vi.mock('node:https', () => ({ request: mocks.request }));

describe('RSS network boundary', () => {
  it.each([
    '127.0.0.1',
    '10.0.0.1',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    '::ffff:127.0.0.1',
    '2001:db8::1',
  ])('blocks restricted address %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
  it('accepts public addresses', () => {
    expect(isPublicAddress('8.8.8.8')).toBe(true);
    expect(isPublicAddress('2606:4700:4700::1111')).toBe(true);
  });
  it('rejects credentials and non-HTTP protocols before DNS', async () => {
    await expect(validateProxyUrl('file:///etc/passwd')).rejects.toThrow();
    await expect(validateProxyUrl('https://user:password@example.com/feed')).rejects.toThrow();
  });
  it('rejects mixed public/private DNS responses', async () => {
    mocks.lookup.mockResolvedValue([
      { address: '8.8.8.8', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ]);
    await expect(validateProxyUrl('https://example.com/feed')).rejects.toThrow('public IP');
  });
});

it('rejects DNS rebinding between validation and connection', async () => {
  mocks.lookup
    .mockResolvedValueOnce([{ address: '8.8.8.8', family: 4 }])
    .mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }]);
  const { openProxySource } = await import('./network.js');
  await expect(openProxySource('https://example.com/feed')).rejects.toThrow('restricted address');
});

it('pins validated DNS and strips custom headers on cross-origin redirects', async () => {
  mocks.lookup.mockResolvedValue([{ address: '8.8.8.8', family: 4 }]);
  mocks.request
    .mockImplementationOnce((_url, options, callback) => {
      expect(options.headers.Authorization).toBe('Bearer private');
      const response = Object.assign(Readable.from([]), {
        statusCode: 302,
        headers: { location: 'https://cdn.example/audio' },
      });
      queueMicrotask(() => callback(response));
      return Object.assign(new EventEmitter(), { setTimeout: vi.fn(), end: vi.fn() });
    })
    .mockImplementationOnce((_url, options, callback) => {
      expect(options.headers).not.toHaveProperty('Authorization');
      const addressCallback = vi.fn();
      options.lookup('cdn.example', {}, addressCallback);
      expect(addressCallback).toHaveBeenCalledWith(null, '8.8.8.8', 4);
      const response = Object.assign(Readable.from(['audio']), { statusCode: 200, headers: {} });
      queueMicrotask(() => callback(response));
      return Object.assign(new EventEmitter(), { setTimeout: vi.fn(), end: vi.fn() });
    });
  const { openProxySource } = await import('./network.js');
  const response = await openProxySource('https://feed.example/audio', {
    Authorization: 'Bearer private',
  });
  response.destroy();
  expect(mocks.request).toHaveBeenCalledTimes(2);
});
