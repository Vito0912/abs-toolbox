import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { DomainEvent } from '@abs-toolbox/contracts/domain';
import type { RenderedNotification } from '@abs-toolbox/automation/notifications';

function subjects(value: unknown, path = '', result: Record<string, unknown> = {}) {
  if (!value || typeof value !== 'object') return result;
  for (const [key, child] of Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) {
    const field = `${path}.${key}`;
    if (key !== 'socketUserId' && /^(id|.*Ids?|username|connected|online)$/.test(key))
      result[field] = child;
    else if (child && typeof child === 'object') subjects(child, field, result);
  }
  return result;
}

export function notificationIdentities(event: DomainEvent, message: RenderedNotification) {
  const type = event.type === 'abs.socket.event' ? `abs.socket.${event.eventName}` : event.type;
  const digest = createHash('sha256')
    .update(JSON.stringify([message.title, message.body]))
    .digest('hex');
  let subject = subjects(event);
  if (event.type === 'abs.socket.event') {
    if (event.payload === null || typeof event.payload !== 'object')
      subject = { ...subject, payload: event.payload, socketUserId: event.socketUserId };
    if (event.eventName === 'user_online')
      subject = {
        userId:
          z.object({ id: z.string() }).safeParse(event.payload).data?.id ?? event.socketUserId,
      };
  }
  const identities: Array<{ key: string; windowMs?: number; perAction?: boolean }> = [
    {
      key: JSON.stringify(['message', type, event.serverId, subject, digest]),
      windowMs: 30_000,
    },
  ];
  if (event.type === 'abs.user.playback.started')
    identities.push({
      key: JSON.stringify([event.type, event.serverId, event.userId, event.sessionId]),
      perAction: true,
    });
  if (
    event.type === 'abs.socket.event' &&
    event.eventName === 'user_session_closed' &&
    event.validation === 'valid'
  ) {
    const session = z.string().min(1).safeParse(event.payload);
    if (session.success)
      identities.push({
        key: JSON.stringify([event.eventName, event.serverId, event.socketUserId, session.data]),
        perAction: true,
      });
  }
  return identities;
}
