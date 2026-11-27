import type { z } from 'zod';
import type {
  Job,
  JobHandler,
  JobStore,
  EnqueueOptions,
  EnqueueResult,
  JobAttemptObserver,
} from './types.js';
export type {
  Job,
  JobHandler,
  JobStore,
  EnqueueOptions,
  EnqueueResult,
  JobStatus,
  JobAttemptObserver,
} from './types.js';

export class PermanentJobError extends Error {}
export class DeferJobError extends Error {
  constructor(readonly runAfter: Date) {
    super('Job is waiting for capacity');
  }
}

export class JobEngine {
  private readonly handlers = new Map<string, (job: Job) => Promise<void>>();
  private readonly running = new Set<Promise<void>>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private started = false;
  private pumping = false;
  private wakeRequested = false;

  constructor(
    private readonly store: JobStore,
    private readonly maxParallel = 4,
    private readonly leaseMilliseconds = 60_000,
    private readonly observeAttempt?: JobAttemptObserver,
  ) {}

  register<T>(kind: string, schema: z.ZodType<T>, run: JobHandler<T>['run']): void {
    if (this.handlers.has(kind)) {
      throw new Error(`Job handler already registered: ${kind}`);
    }
    this.handlers.set(kind, async (job) => run(schema.parse(job.payload), job));
  }

  async enqueue(kind: string, payload: unknown, options?: EnqueueOptions): Promise<EnqueueResult> {
    if (!this.handlers.has(kind)) {
      throw new Error(`No job handler registered: ${kind}`);
    }
    const result = await this.store.enqueue(kind, payload, options);
    this.wake();
    return result;
  }

  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.wake();
  }

  async stop(): Promise<void> {
    this.started = false;
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = null;
    await Promise.allSettled(this.running);
  }

  wake(): void {
    if (!this.started) {
      return;
    }
    if (this.pumping) {
      this.wakeRequested = true;
      return;
    }
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = null;
    void this.pump().catch(() => {
      if (this.started) {
        this.timer = setTimeout(() => this.wake(), 5_000);
      }
    });
  }

  private async pump(): Promise<void> {
    if (this.pumping || !this.started) {
      return;
    }
    this.pumping = true;
    try {
      while (this.started && this.running.size < this.maxParallel) {
        const job = await this.store.claimNext(new Date(), this.leaseMilliseconds);
        if (!job) {
          break;
        }
        const task = this.execute(job);
        this.running.add(task);
        void task.then(
          () => {
            this.running.delete(task);
            this.wake();
          },
          () => {
            this.running.delete(task);
            this.wake();
          },
        );
      }
      if (this.started && this.running.size < this.maxParallel) {
        const next = await this.store.nextDueAt();
        if (next) {
          this.timer = setTimeout(() => this.wake(), Math.max(0, next.getTime() - Date.now()));
        }
      }
    } finally {
      this.pumping = false;
      if (this.wakeRequested) {
        this.wakeRequested = false;
        this.wake();
      }
    }
  }

  private async execute(job: Job): Promise<void> {
    const started = performance.now();
    let result: 'succeeded' | 'failed' | null = null;
    const handler = this.handlers.get(job.kind);
    if (!handler) {
      await this.store.failOrRetry(job.id, `No handler registered for ${job.kind}`, new Date());
      this.observeAttempt?.(job.kind, 'failed', (performance.now() - started) / 1000);
      return;
    }
    const heartbeat = setInterval(
      () => {
        void this.store
          .renewLease(job.id, new Date(Date.now() + this.leaseMilliseconds))
          .catch(() => undefined);
      },
      Math.max(1000, Math.floor(this.leaseMilliseconds / 2)),
    );
    try {
      await handler(job);
      await this.store.succeed(job.id);
      result = 'succeeded';
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      if (error instanceof DeferJobError) {
        await this.store.defer(job.id, error.runAfter);
      } else if (error instanceof PermanentJobError) {
        await this.store.failPermanent(job.id, message);
        result = 'failed';
      } else {
        const delay = Math.min(60_000, 1000 * 2 ** Math.min(job.attempt, 6));
        await this.store.failOrRetry(job.id, message, new Date(Date.now() + delay));
        result = 'failed';
      }
    } finally {
      clearInterval(heartbeat);
      if (result) {
        this.observeAttempt?.(job.kind, result, (performance.now() - started) / 1000);
      }
    }
  }
}
