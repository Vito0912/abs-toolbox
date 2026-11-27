import { RssAudioCache } from './cache.js';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { hashOpaqueToken, newOpaqueToken } from '@abs-toolbox/database';
import type {
  EncryptedSecretRepository,
  SqliteConversionRepository,
  SqliteRssProxyRepository,
} from '@abs-toolbox/database';
import { audioFormat, convertProxyAudio } from './audio.js';
import { readProxyFeed, validateProxyUrl } from './network.js';
import { rewriteRss } from './xml.js';
import type { RssFeedInput, RssFeedUpdateInput } from './types.js';

export class RssProxyService {
  private readonly cache: RssAudioCache;
  private feedRequests = 0;
  private closing = false;
  private readonly encryptionKey: Buffer | null;

  constructor(
    private readonly repository: SqliteRssProxyRepository,
    private readonly profiles: SqliteConversionRepository,
    private readonly secrets: EncryptedSecretRepository | null,
    masterKey: string | undefined,
    private readonly publicUrl: string,
    onCacheError?: (error: unknown) => void,
  ) {
    this.cache = new RssAudioCache(onCacheError);
    this.encryptionKey = masterKey
      ? createHash('sha256')
          .update('rss-proxy-v1')
          .update(Buffer.from(masterKey, 'base64'))
          .digest()
      : null;
  }

  async state() {
    const feeds = [];
    for (const feed of await this.repository.feeds()) {
      const token = await this.secrets?.get(feed.token_secret_id);
      if (token) {
        feeds.push({
          id: feed.id,
          name: feed.name,
          profileId: feed.profile_id,
          cacheDays: feed.cache_days,
          subscriptionUrl: this.subscriptionUrl(token),
        });
      }
    }
    return { enabled: await this.repository.enabled(), configured: !!this.secrets, feeds };
  }

  async setEnabled(enabled: boolean) {
    if (enabled && !this.secrets) {
      throw new Error('APP_MASTER_KEY is required to enable RSS proxy');
    }
    await this.repository.setEnabled(enabled);
    if (!enabled) {
      await this.cache.invalidate();
    }
    return this.state();
  }

  async create(input: RssFeedInput) {
    if (!this.secrets) {
      throw new Error('APP_MASTER_KEY is required to store feed URLs');
    }
    await validateProxyUrl(input.sourceUrl);
    if (!(await this.profiles.profiles()).some((profile) => profile.id === input.profileId)) {
      throw new Error('Select an existing output profile');
    }
    const token = newOpaqueToken();
    const sourceId = await this.secrets.save(
      JSON.stringify({
        url: input.sourceUrl,
        headers:
          input.headerName && input.headerValue ? { [input.headerName]: input.headerValue } : {},
      }),
    );
    let tokenId: string | undefined;
    try {
      tokenId = await this.secrets.save(token);
      const feed = await this.repository.create({
        name: input.name,
        cache_days: input.cacheDays,
        profile_id: input.profileId,
        source_secret_id: sourceId,
        token_secret_id: tokenId,
        token_hash: hashOpaqueToken(token),
      });
      return {
        id: feed.id,
        name: feed.name,
        profileId: feed.profile_id,
        cacheDays: feed.cache_days,
        subscriptionUrl: this.subscriptionUrl(token),
      };
    } catch (error) {
      await this.secrets.delete(sourceId);
      if (tokenId) {
        await this.secrets.delete(tokenId);
      }
      throw error;
    }
  }

  async details(id: string) {
    const feed = await this.repository.get(id);
    if (!feed || !this.secrets) {
      return null;
    }
    const [credentials, token] = await Promise.all([
      this.source(feed.source_secret_id),
      this.secrets.get(feed.token_secret_id),
    ]);
    if (!credentials || !token) {
      return null;
    }
    return {
      id: feed.id,
      name: feed.name,
      profileId: feed.profile_id,
      cacheDays: feed.cache_days,
      subscriptionUrl: this.subscriptionUrl(token),
      sourceConfigured: true,
      headerNames: Object.keys(credentials.headers),
    };
  }

  async update(id: string, input: RssFeedUpdateInput) {
    if (!this.secrets) {
      throw new Error('APP_MASTER_KEY is required to store feed URLs');
    }
    const existing = await this.repository.get(id);
    if (!existing) {
      return null;
    }
    const old = await this.source(existing.source_secret_id);
    const sourceUrl = input.sourceUrl ?? old?.url;
    if (!sourceUrl) throw new Error('Saved source URL is missing');
    await validateProxyUrl(sourceUrl);
    if (!(await this.profiles.profiles()).some((profile) => profile.id === input.profileId)) {
      throw new Error('Select an existing output profile');
    }
    if (input.keepExistingHeader && !old) {
      throw new Error('Saved source credentials are missing');
    }
    const token = await this.secrets.get(existing.token_secret_id);
    if (!token) {
      throw new Error('Saved subscription token is missing');
    }
    const headers = input.keepExistingHeader
      ? (old?.headers ?? {})
      : input.headerName && input.headerValue
        ? { [input.headerName]: input.headerValue }
        : {};
    const sourceId = await this.secrets.save(JSON.stringify({ url: sourceUrl, headers }));
    try {
      const updated = await this.repository.update(id, {
        name: input.name,
        profile_id: input.profileId,
        source_secret_id: sourceId,
        cache_days: input.cacheDays,
      });
      if (!updated) {
        await this.secrets.delete(sourceId);
        return null;
      }
      await this.cache.invalidate(id);
      return {
        id,
        name: updated.name,
        profileId: updated.profile_id,
        cacheDays: updated.cache_days,
        subscriptionUrl: this.subscriptionUrl(token),
      };
    } catch (error) {
      if ((await this.repository.get(id))?.source_secret_id !== sourceId) {
        await this.secrets.delete(sourceId);
      }
      throw error;
    }
  }

  async delete(id: string) {
    const removed = await this.repository.delete(id);
    if (removed) {
      await this.cache.invalidate(id);
    }
    return removed;
  }

  private subscriptionUrl(token: string) {
    return new URL(`/rss/${token}/feed.xml`, this.publicUrl).href;
  }

  private async authorize(token: string) {
    if (
      this.closing ||
      !this.encryptionKey ||
      !this.secrets ||
      !(await this.repository.enabled())
    ) {
      return null;
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
      return null;
    }
    const feed = await this.repository.find(hashOpaqueToken(token));
    if (!feed) {
      return null;
    }
    const profile = (await this.profiles.profiles()).find(
      (profile) => profile.id === feed.profile_id,
    );
    if (!profile) {
      return null;
    }
    return { feed, profile };
  }

  private seal(url: string, feedId: string) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey!, nonce);
    cipher.setAAD(Buffer.from(feedId));
    const ciphertext = Buffer.concat([cipher.update(url, 'utf8'), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString('base64url');
  }

  private unseal(value: string, feedId: string) {
    if (value.length > 12_000) {
      throw new Error('Invalid enclosure');
    }
    const buffer = Buffer.from(value, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey!, buffer.subarray(0, 12));
    decipher.setAAD(Buffer.from(feedId));
    decipher.setAuthTag(buffer.subarray(12, 28));
    return Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]).toString('utf8');
  }

  async feed(token: string) {
    const authorized = await this.authorize(token);
    if (!authorized) {
      return null;
    }
    if (this.feedRequests >= 4) {
      throw new Error('Proxy busy');
    }
    this.feedRequests++;
    try {
      const credentials = await this.source(authorized.feed.source_secret_id);
      if (!credentials) {
        return null;
      }
      const source = await readProxyFeed(credentials.url, credentials.headers);
      return rewriteRss(
        source.xml,
        source.url,
        (audioUrl) => {
          const destination = new URL(`/rss/${token}/audio`, this.publicUrl);
          destination.searchParams.set('source', this.seal(audioUrl, authorized.feed.id));
          return destination.href;
        },
        audioFormat(authorized.profile).mime,
      );
    } finally {
      this.feedRequests--;
    }
  }

  async audio(token: string, source: string) {
    const authorized = await this.authorize(token);
    if (!authorized) {
      return null;
    }
    let url: string;
    try {
      url = this.unseal(source, authorized.feed.id);
    } catch {
      return null;
    }
    const credentials = await this.source(authorized.feed.source_secret_id);
    if (!credentials) {
      return null;
    }
    const headers =
      new URL(url).origin === new URL(credentials.url).origin ? credentials.headers : {};
    const key = createHash('sha256')
      .update(authorized.feed.id)
      .update(authorized.feed.source_secret_id)
      .update(url)
      .update(JSON.stringify(headers))
      .update(JSON.stringify(authorized.profile))
      .digest('hex');
    return this.cache.acquire(key, authorized.feed.id, authorized.feed.cache_days, () =>
      convertProxyAudio(url, authorized.profile, headers),
    );
  }

  private async source(secretId: string) {
    const value = await this.secrets!.get(secretId);
    if (!value) {
      return null;
    }
    return z
      .object({ url: z.string().url(), headers: z.record(z.string(), z.string()) })
      .parse(JSON.parse(value) as unknown);
  }

  async close() {
    this.closing = true;
    await this.cache.close();
  }
}

export const rssAudioQuerySchema = z.object({ source: z.string().min(1).max(12_000) });
