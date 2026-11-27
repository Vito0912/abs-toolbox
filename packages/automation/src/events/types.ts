import type { DomainEvent } from '@abs-toolbox/contracts/domain';

export type Handler<TType extends DomainEvent['type']> = (
  event: Extract<DomainEvent, { type: TType }>,
) => Promise<void> | void;
export type Unsubscribe = () => void;

export interface DomainEventBus {
  publish<T extends DomainEvent>(event: T): Promise<void>;
  subscribe<TType extends DomainEvent['type']>(type: TType, handler: Handler<TType>): Unsubscribe;
}
