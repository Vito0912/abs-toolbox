import { describe, expect, it } from 'vitest';
import { InProcessDomainEventBus } from '@abs-toolbox/automation/events';
import type { DomainEvent } from '@abs-toolbox/contracts/domain';
import { PlaybackService } from './playback-service.js';

describe('playback session transitions', () => {
  it('emits once per session across concurrent updates, empty states and reconnects', async () => {
    const bus = new InProcessDomainEventBus();
    const playback = new PlaybackService(bus, async () => [], { warn: () => undefined });
    const started: DomainEvent[] = [];
    bus.subscribe('abs.user.playback.started', async (event) => {
      started.push(event);
      await Promise.resolve();
    });
    playback.start();
    await bus.publish({
      type: 'toolbox.abs.connection.changed',
      serverId: 'server',
      connectionKind: 'admin',
      userId: 'admin',
      connected: true,
      occurredAt: '2026-09-27T00:00:00.000Z',
    });

    const update = (sessionId: string | null, userId = 'alice') =>
      bus.publish({
        type: 'abs.user.session.updated',
        serverId: 'server',
        userId,
        username: userId === 'alice' ? 'Alice' : 'Bob',
        sessionId,
        itemId: sessionId ? 'book' : null,
        itemTitle: sessionId ? 'Dune' : null,
        duration: sessionId ? 3600 : null,
        deviceDescription: sessionId ? 'Phone' : null,
        occurredAt: '2026-09-27T00:00:00.000Z',
      });

    await Promise.all([update('session-one'), update('session-one')]);
    await update('session-one');
    await update(null);
    await update('session-one');
    await update('session-two');
    await update('session-one');
    await update('session-two', 'bob');

    await bus.publish({
      type: 'toolbox.abs.connection.changed',
      serverId: 'server',
      connectionKind: 'admin',
      userId: 'admin',
      connected: false,
      occurredAt: 'later',
    });
    await bus.publish({
      type: 'toolbox.abs.connection.changed',
      serverId: 'server',
      connectionKind: 'admin',
      userId: 'admin',
      connected: true,
      occurredAt: 'later',
    });
    await update('session-two');
    expect(started).toHaveLength(3);
    expect(started[0]).toMatchObject({
      type: 'abs.user.playback.started',
      userId: 'alice',
      sessionId: 'session-one',
      itemTitle: 'Dune',
      deviceDescription: 'Phone',
    });
    expect(started[1]).toMatchObject({ userId: 'alice', sessionId: 'session-two' });
    expect(started[2]).toMatchObject({ userId: 'bob', sessionId: 'session-two' });

    playback.stop();
  });
});
