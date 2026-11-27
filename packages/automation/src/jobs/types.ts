import type { z } from 'zod';

export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'skipped';
export interface Job {
  id: string;
  kind: string;
  payload: unknown;
  status: JobStatus;
  attempt: number;
  maxAttempts: number;
  runAfter: string;
  leaseUntil: string | null;
  error: string | null;
}

export interface EnqueueOptions {
  dedupeKey?: string;
  runAfter?: Date;
  maxAttempts?: number;
  expediteExisting?: boolean;
}
export interface EnqueueResult {
  id: string;
  created: boolean;
}

export interface JobStore {
  enqueue(kind: string, payload: unknown, options?: EnqueueOptions): Promise<EnqueueResult>;
  claimNext(now: Date, leaseMilliseconds: number): Promise<Job | null>;
  succeed(id: string): Promise<void>;
  failOrRetry(id: string, error: string, retryAt: Date): Promise<void>;
  failPermanent(id: string, error: string): Promise<void>;
  defer(id: string, runAfter: Date): Promise<void>;
  renewLease(id: string, leaseUntil: Date): Promise<void>;
  nextDueAt(): Promise<Date | null>;
}

export interface JobHandler<T> {
  schema: z.ZodType<T>;
  run(payload: T, job: Job): Promise<void>;
}

export type JobAttemptObserver = (
  kind: string,
  status: 'succeeded' | 'failed',
  durationSeconds: number,
) => void;
