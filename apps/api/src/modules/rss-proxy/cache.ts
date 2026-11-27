import { removeCachedAudio } from './audio.js';
import type { AudioCacheEntry, AudioLease, CachedAudio } from './types.js';

export class RssAudioCache {
  private readonly entries = new Map<string, AudioCacheEntry>();
  private readonly pending = new Map<string, Promise<AudioCacheEntry>>();
  private readonly generations = new Map<string, number>();
  private closed = false;
  constructor(private readonly onError: (error: unknown) => void = () => {}) {}

  async acquire(
    key: string,
    feedId: string,
    days: number,
    create: () => Promise<CachedAudio>,
  ): Promise<AudioLease> {
    if (this.closed) {
      throw new Error('Proxy closing');
    }
    let entry = this.entries.get(key);
    if (entry && (entry.retired || entry.expiresAt <= Date.now())) {
      entry.retired = true;
      if (!entry.users) {
        await this.dispose(entry);
      }
      entry = undefined;
    }
    if (!entry) {
      let pending = this.pending.get(key);
      if (!pending) {
        if (this.pending.size >= 2) {
          throw new Error('Proxy busy');
        }
        pending = this.create(key, feedId, days, create).finally(() => this.pending.delete(key));
        this.pending.set(key, pending);
      }
      entry = await pending;
    }
    if (this.closed) {
      if (!entry.users) {
        await this.dispose(entry);
      }
      throw new Error('Proxy closing');
    }
    entry.users += 1;
    let released = false;
    const leased = entry;
    return {
      path: entry.path,
      mime: entry.mime,
      size: entry.size,
      release: async () => {
        if (released) {
          return;
        }
        released = true;
        leased.users -= 1;
        if (
          !leased.users &&
          (leased.days === 0 || leased.retired || leased.expiresAt <= Date.now())
        ) {
          await this.dispose(leased);
        }
      },
    };
  }

  private async create(
    key: string,
    feedId: string,
    days: number,
    produce: () => Promise<CachedAudio>,
  ) {
    const generation = this.generations.get(feedId) ?? 0;
    this.generations.set(feedId, generation);
    const audio = await produce();
    let total = audio.size + [...this.entries.values()].reduce((sum, entry) => sum + entry.size, 0);
    for (const entry of this.entries.values()) {
      if (total <= 2 * 1024 ** 3 && this.entries.size < 8) {
        break;
      }
      if (entry.users) {
        continue;
      }
      total -= entry.size;
      await this.dispose(entry);
    }
    total = audio.size + [...this.entries.values()].reduce((sum, entry) => sum + entry.size, 0);
    if (total > 2 * 1024 ** 3 || this.entries.size >= 8) {
      await removeCachedAudio(audio);
      throw new Error('Proxy busy');
    }
    const entry: AudioCacheEntry = {
      ...audio,
      key,
      feedId,
      days,
      expiresAt: days ? Date.now() + days * 86_400_000 : Infinity,
      users: 0,
      retired: this.closed || generation !== (this.generations.get(feedId) ?? 0),
    };
    this.entries.set(key, entry);
    if (days > 0) {
      this.schedule(entry);
    }
    return entry;
  }

  private schedule(entry: AudioCacheEntry) {
    entry.timer = setTimeout(
      () => {
        if (entry.expiresAt > Date.now()) {
          this.schedule(entry);
          return;
        }
        entry.retired = true;
        if (!entry.users) {
          void this.dispose(entry).catch(this.onError);
        }
      },
      Math.min(Math.max(0, entry.expiresAt - Date.now()), 2_147_483_647),
    );
    entry.timer.unref();
  }

  private async dispose(entry: AudioCacheEntry) {
    clearTimeout(entry.timer);
    entry.retired = true;
    await removeCachedAudio(entry);
    if (this.entries.get(entry.key) === entry) {
      this.entries.delete(entry.key);
    }
  }

  async invalidate(feedId?: string) {
    for (const id of feedId
      ? [feedId]
      : new Set([
          ...this.generations.keys(),
          ...[...this.entries.values()].map((entry) => entry.feedId),
        ])) {
      this.generations.set(id, (this.generations.get(id) ?? 0) + 1);
    }
    for (const entry of this.entries.values()) {
      if (feedId && entry.feedId !== feedId) {
        continue;
      }
      entry.retired = true;
      clearTimeout(entry.timer);
      if (!entry.users) {
        try {
          await this.dispose(entry);
        } catch (error) {
          this.onError(error);
        }
      }
    }
  }

  async close() {
    this.closed = true;
    await Promise.allSettled(this.pending.values());
    await this.invalidate();
  }
}
