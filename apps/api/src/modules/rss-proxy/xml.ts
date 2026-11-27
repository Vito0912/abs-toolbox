import { DOMParser, XMLSerializer } from '@xmldom/xmldom';

export function rewriteRss(
  xml: string,
  sourceUrl: string,
  rewrite: (url: string) => string,
  mime: string,
): string {
  if (/<!\s*(DOCTYPE|ENTITY)/i.test(xml)) throw new Error('DTD and entities are not allowed');
  const document = new DOMParser({
    onError: () => {
      throw new Error('Invalid RSS XML');
    },
  }).parseFromString(xml, 'application/xml');
  if (document.documentElement?.localName !== 'rss') throw new Error('An RSS 2.0 feed is required');
  const enclosures = Array.from(document.getElementsByTagName('enclosure'));
  if (enclosures.length > 1000) throw new Error('Feed exceeds 1000 enclosures');
  for (const enclosure of enclosures) {
    const url = enclosure.getAttribute('url');
    if (!url) continue;
    enclosure.setAttribute('url', rewrite(new URL(url, sourceUrl).href));
    enclosure.setAttribute('type', mime);
    enclosure.setAttribute('length', '0');
  }
  for (const element of Array.from(document.getElementsByTagName('*'))) {
    if (
      (element.localName === 'link' && element.getAttribute('rel') === 'self') ||
      (element.namespaceURI === 'http://search.yahoo.com/mrss/' &&
        ['content', 'group'].includes(element.localName ?? '')) ||
      (element.namespaceURI?.includes('podcastindex.org') &&
        element.localName === 'alternateEnclosure') ||
      element.localName === 'new-feed-url'
    ) {
      element.parentNode?.removeChild(element);
    }
  }
  return new XMLSerializer().serializeToString(document);
}
