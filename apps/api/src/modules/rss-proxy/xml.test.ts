import { describe, expect, it } from 'vitest';
import { rewriteRss } from './xml.js';

describe('RSS enclosure rewriting', () => {
  it('preserves episode metadata while replacing enclosures and removing bypass links', () => {
    const xml = rewriteRss(
      `<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>Podcast &amp; books</title><atom:link rel="self" href="https://secret/feed"/><item><guid>episode-1</guid><title>One</title><enclosure url="../audio.mp3?key=secret" length="123" type="audio/mpeg"/></item></channel></rss>`,
      'https://public.example/podcast/feed.xml',
      (url) => {
        expect(url).toBe('https://public.example/audio.mp3?key=secret');
        return 'https://toolbox.example/rss/private/audio?source=sealed';
      },
      'audio/ogg',
    );
    expect(xml).toContain('episode-1');
    expect(xml).toContain('Podcast &amp; books');
    expect(xml).toContain('source=sealed');
    expect(xml).toContain('type="audio/ogg"');
    expect(xml).not.toContain('key=secret');
    expect(xml).not.toContain('https://secret/feed');
    expect(xml).not.toContain('length="123"');
  });
  it('rejects external entities and malformed XML', () => {
    expect(() =>
      rewriteRss('<!DOCTYPE rss [<!ENTITY x SYSTEM "file:///etc/passwd">]><rss/>', '', String, ''),
    ).toThrow();
    expect(() => rewriteRss('<rss><channel></rss>', '', String, '')).toThrow();
    expect(() => rewriteRss('<html/>', '', String, '')).toThrow('RSS');
  });
});
