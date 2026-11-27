import { Button } from './button.js';
import { cn } from '../../lib/utils.js';
import type {
  LoadingStateProps,
  ErrorStateProps,
  StatusMessageProps,
  StatusBadgeProps,
  QueryStatusProps,
} from './types.js';

export function LoadingState({ label, compact = false }: LoadingStateProps) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="space-y-3 py-2">
      <span className="flex items-center gap-2 text-sm text-zinc-400">
        <span aria-hidden="true" className="size-2 rounded-full bg-zinc-500" />
        {label}
      </span>
      {!compact && (
        <div aria-hidden="true" className="space-y-2">
          <div className="h-9 rounded-md bg-zinc-900" />
          <div className="h-9 rounded-md bg-zinc-900" />
          <div className="h-9 w-2/3 rounded-md bg-zinc-900" />
        </div>
      )}
    </div>
  );
}

export function ErrorState({ message, onRetry }: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-red-900/60 bg-red-950/20 px-3 py-2 text-sm text-red-300"
    >
      <span>{message}</span>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

export function StatusMessage({ children, tone = 'neutral', className }: StatusMessageProps) {
  return (
    <p
      role="status"
      aria-live="polite"
      className={cn(
        'flex items-center gap-2 text-sm',
        tone === 'success'
          ? 'text-emerald-400'
          : tone === 'warning'
            ? 'text-amber-400'
            : 'text-zinc-400',
        className,
      )}
    >
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />
      {children}
    </p>
  );
}

export function StatusBadge({ status }: StatusBadgeProps) {
  const normalized = status.toLowerCase().replaceAll('-', ' ');
  const success = ['succeeded', 'sent', 'connected', 'up to date', 'active', 'enabled'].includes(
    normalized,
  );
  const failure = ['failed', 'error', 'invalid', 'disconnected', 'offline'].includes(normalized);
  const pending = [
    'queued',
    'running',
    'encoding',
    'embedding',
    'syncing',
    'sending',
    'reconciling',
    'pending',
  ].includes(normalized);
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium',
        success
          ? 'border-emerald-900 bg-emerald-950/30 text-emerald-400'
          : failure
            ? 'border-red-900 bg-red-950/30 text-red-400'
            : pending
              ? 'border-amber-900 bg-amber-950/30 text-amber-400'
              : 'border-zinc-700 bg-zinc-900 text-zinc-400',
      )}
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {normalized}
    </span>
  );
}

export function QueryStatus({ label, query, compact = false }: QueryStatusProps) {
  if (query.isPending) return <LoadingState label={`Loading ${label}…`} compact={compact} />;
  if (query.isError)
    return (
      <ErrorState
        message={
          query.data === undefined
            ? `Could not load ${label}.`
            : `Could not refresh ${label}. Showing the last loaded data.`
        }
        onRetry={() => {
          void query.refetch();
        }}
      />
    );
  return null;
}
