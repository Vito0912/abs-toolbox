import type { DomainEventBus, Unsubscribe } from '@abs-toolbox/automation/events';
import type { OpenSessionsReader, PlaybackLogger } from './types.js';

export class PlaybackService {
  private readonly seenSessions = new Map<string, true>();
  private readonly primedServers = new Set<string>();
  private readonly subscriptions: Unsubscribe[] = [];

  constructor(
    private readonly bus: DomainEventBus,
    private readonly openSessions: OpenSessionsReader,
    private readonly logger: PlaybackLogger,
  ) {}

  start(): void {
    this.subscriptions.push(
      this.bus.subscribe('toolbox.abs.connection.changed', async (event) => {
        if (event.connectionKind !== 'admin') {
          return;
        }
        if (!event.connected) {
          this.primedServers.delete(event.serverId);
          return;
        }

        try {
          const open = await this.openSessions(event.serverId);
          for (const session of open)
            this.remember(JSON.stringify([event.serverId, session.userId, session.id]));
          this.primedServers.add(event.serverId);
        } catch (error) {
          this.primedServers.delete(event.serverId);
          this.logger.warn({ serverId: event.serverId, error }, 'ABS playback baseline failed');
        }
      }),
    );

    this.subscriptions.push(
      this.bus.subscribe('abs.user.session.updated', async (event) => {
        if (!this.primedServers.has(event.serverId)) {
          return;
        }

        if (!event.sessionId || !event.itemId) return;
        const key = JSON.stringify([event.serverId, event.userId, event.sessionId]);
        if (this.seenSessions.has(key)) return;
        this.remember(key);
        try {
          await this.bus.publish({
            type: 'abs.user.playback.started',
            serverId: event.serverId,
            userId: event.userId,
            username: event.username,
            sessionId: event.sessionId,
            itemId: event.itemId,
            itemTitle: event.itemTitle,
            duration: event.duration,
            deviceDescription: event.deviceDescription,
            occurredAt: event.occurredAt,
          });
        } catch (error) {
          this.seenSessions.delete(key);
          throw error;
        }
      }),
    );
  }

  stop(): void {
    for (const unsubscribe of this.subscriptions.splice(0)) {
      unsubscribe();
    }
    this.seenSessions.clear();
    this.primedServers.clear();
  }

  private remember(key: string): void {
    this.seenSessions.set(key, true);
    if (this.seenSessions.size > 10_000) {
      const oldest = this.seenSessions.keys().next().value;
      if (oldest !== undefined) this.seenSessions.delete(oldest);
    }
  }
}
