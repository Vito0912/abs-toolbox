import { expect, it } from 'vitest';
import { routeAbsPacket } from '@abs-toolbox/contracts/abs-ws';
import { normalizeAbsEvent } from '../connector/index.js';

it.each(['collection_added', 'collection_updated', 'collection_removed'])(
  'normalizes %s',
  (eventName) => {
    const packet = routeAbsPacket('server', { kind: 'admin', userId: 'vito' }, eventName, {
      id: 'collection',
    });
    expect(packet?.validation).toBe('valid');
    expect(normalizeAbsEvent(packet!)).toMatchObject({
      type: `abs.collection.${eventName.slice(11)}`,
      collectionId: 'collection',
    });
  },
);
it.each(['user_online', 'user_offline'])(
  'normalizes %s with the event user rather than the socket user',
  (eventName) => {
    const packet = routeAbsPacket('server', { kind: 'admin', userId: 'vito' }, eventName, {
      id: 'alice',
      username: 'Alice',
      session: null,
    });
    expect(packet?.validation).toBe('valid');
    expect(normalizeAbsEvent(packet!)).toMatchObject({
      type: 'abs.user.presence.changed',
      userId: 'alice',
      username: 'Alice',
      online: eventName === 'user_online',
    });
    expect(
      routeAbsPacket('server', { kind: 'user', userId: 'alice' }, eventName, {
        id: 'alice',
        session: null,
      }),
    ).toBeNull();
  },
);
it('rejects malformed presence and collection packets', () => {
  for (const eventName of ['collection_added', 'user_online', 'user_offline']) {
    const packet = routeAbsPacket('server', { kind: 'admin', userId: 'vito' }, eventName, {});
    expect(packet?.validation).toBe('invalid');
    expect(normalizeAbsEvent(packet!)).toBeNull();
  }
});
