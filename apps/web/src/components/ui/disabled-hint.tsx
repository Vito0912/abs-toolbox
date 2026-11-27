import { useId } from 'react';
import type { DisabledHintProps } from './types.js';

export function DisabledHint({ reason, children, hoverOnly = false }: DisabledHintProps) {
  const id = useId();
  return (
    <div title={reason} aria-describedby={reason ? id : undefined} className="min-w-0">
      {children}
      {reason && (
        <p id={id} className={hoverOnly ? 'sr-only' : 'mt-1 text-xs text-zinc-400'}>
          {reason}
        </p>
      )}
    </div>
  );
}
