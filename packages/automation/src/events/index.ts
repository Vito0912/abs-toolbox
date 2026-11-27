import type { DomainEvent } from '@abs-toolbox/contracts/domain';
import type { DomainEventBus, Handler, Unsubscribe } from './types.js';
export type { DomainEventBus, Handler, Unsubscribe } from './types.js';

export class InProcessDomainEventBus implements DomainEventBus {
  private readonly handlers = new Map<
    DomainEvent['type'],
    Set<(event: never) => Promise<void> | void>
  >();

  async publish<T extends DomainEvent>(event: T): Promise<void> {
    const handlers = this.handlers.get(event.type);
    if (!handlers) {
      return;
    }
    await Promise.all([...handlers].map((handler) => Promise.resolve(handler(event as never))));
  }

  subscribe<TType extends DomainEvent['type']>(type: TType, handler: Handler<TType>): Unsubscribe {
    let handlers = this.handlers.get(type);
    if (!handlers) {
      handlers = new Set();
      this.handlers.set(type, handlers);
    }
    const wrapped = handler as (event: never) => Promise<void> | void;
    handlers.add(wrapped);
    return () => {
      handlers.delete(wrapped);
      if (handlers.size === 0) {
        this.handlers.delete(type);
      }
    };
  }
}
