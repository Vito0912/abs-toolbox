import { afterEach, describe, expect, it, vi } from 'vitest';
import { AbsRestClient, AbsRestPayloadError } from './index.js';

afterEach(() => vi.unstubAllGlobals());

describe('ABS REST response validation', () => {
  it('rejects a malformed authenticated user before it reaches application services', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ id: 42, type: 'admin' }, { status: 200 })),
    );

    const client = new AbsRestClient('http://abs.example', 'admin-token');
    await expect(client.currentUser()).rejects.toBeInstanceOf(AbsRestPayloadError);
  });

  it('accepts a valid narrow library response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ libraries: [{ id: 'library', name: 'Audiobooks' }] }, { status: 200 }),
      ),
    );

    const client = new AbsRestClient('http://abs.example', 'admin-token');
    expect(await client.libraries()).toEqual({
      libraries: [{ id: 'library', name: 'Audiobooks' }],
    });
  });

  it('preserves HTTP 404 so missing collections can be recreated', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ error: 'Not found' }, { status: 404 })),
    );

    const client = new AbsRestClient('http://abs.example', 'admin-token');
    await expect(client.collectionMembers('missing')).rejects.toMatchObject({
      status: 404,
    });
  });

  it('validates open playback sessions used to prime notification state', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ sessions: [{ id: 'session-one', userId: 'alice' }], shareSessions: [] }),
      ),
    );

    const client = new AbsRestClient('http://abs.example', 'admin-token');
    expect(await client.openSessions()).toEqual([{ id: 'session-one', userId: 'alice' }]);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ sessions: [{ id: 42 }] })),
    );
    await expect(client.openSessions()).rejects.toBeInstanceOf(AbsRestPayloadError);
  });
});

it('requests full author and series references and does not collapse series', async () => {
  const fetch = vi.fn(async () => Response.json({ results: [], total: 0 }));
  vi.stubGlobal('fetch', fetch);
  const client = new AbsRestClient('http://abs.example', 'token');
  const items = [];
  for await (const item of client.libraryItems('library')) items.push(item);
  expect(items).toEqual([]);
  const request = fetch.mock.calls[0] as unknown as [Request];
  const url = new URL(request[0].url);
  expect(url.searchParams.get('include')).toBe('authors,series');
  expect(url.searchParams.get('collapseseries')).toBe('0');
});

it('reads full item details in bounded batches and validates IDs before publishing shared state', async () => {
  const detail = {
    id: 'book',
    libraryId: 'library',
    mediaType: 'book',
    isMissing: false,
    media: {
      id: 'media',
      metadata: { title: 'Book', authors: [{ name: 'Author' }] },
      audioFiles: [{ codec: 'aac', metadata: { filename: 'book.m4b', size: 100 }, duration: 60 }],
    },
  };
  const fetch = vi.fn(async () => Response.json({ libraryItems: [detail] }));
  vi.stubGlobal('fetch', fetch);
  const observe = vi.fn(async () => {});
  const client = new AbsRestClient('https://abs.test', 'token', undefined, {
    revision: async () => 1,
    observe,
  });
  const result = await client.batchLibraryItems(['book']);
  expect(result[0]?.media.audioFiles?.[0]).toMatchObject({
    metadata: { filename: 'book.m4b', size: 100 },
    duration: 60,
  });
  expect(observe).toHaveBeenCalledTimes(1);
  observe.mockClear();
  await expect(client.batchLibraryItems(['another-book'])).rejects.toThrow('unexpected item IDs');
  expect(observe).not.toHaveBeenCalled();
  await expect(
    client.batchLibraryItems(Array.from({ length: 101 }, (_, index) => String(index))),
  ).rejects.toThrow('limited to 100');
});
