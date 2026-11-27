import type { DomainEventBus, Unsubscribe } from '@abs-toolbox/automation/events';
import type { SqliteUserProgressRepository } from '@abs-toolbox/database';

export class UserProgressService {
  private unsubscribe: Unsubscribe | null = null;

  constructor(
    private readonly repository: SqliteUserProgressRepository,
    private readonly bus: DomainEventBus,
  ) {}

  start(): void {
    this.unsubscribe = this.bus.subscribe('abs.user.progress.updated', async (event) => {
      const becameFinished = await this.repository.update(event.serverId, event.userId, {
        itemId: event.itemId,
        episodeId: event.episodeId,
        progress: event.progress,
        currentTime: event.currentTime,
        duration: event.duration,
        isFinished: event.isFinished,
        sourceUpdatedAt: event.sourceUpdatedAt,
      });
      if (becameFinished) {
        await this.bus.publish({
          type: 'abs.user.media.finished',
          serverId: event.serverId,
          userId: event.userId,
          itemId: event.itemId,
          duration: event.duration,
          sessionId: event.sessionId,
          deviceDescription: event.deviceDescription,
          occurredAt: event.occurredAt,
        });
      }
    });
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }
}
