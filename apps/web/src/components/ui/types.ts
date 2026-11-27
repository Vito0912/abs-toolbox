import type { ButtonHTMLAttributes } from 'react';
import type { VariantProps } from 'class-variance-authority';
import type { buttonVariants } from './button.js';

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export interface LoadingStateProps {
  label: string;
  compact?: boolean;
}

export interface ErrorStateProps {
  message: string;
  onRetry?: (() => void) | undefined;
}

export interface StatusMessageProps {
  children: React.ReactNode;
  tone?: 'neutral' | 'success' | 'warning';
  className?: string;
}

export interface StatusBadgeProps {
  status: string;
}

export interface QueryStatusProps {
  label: string;
  query: {
    isPending: boolean;
    isFetching: boolean;
    isError: boolean;
    data: unknown;
    refetch(): unknown;
  };
  compact?: boolean;
}

export interface RuleTextEditorProps<T> {
  value: unknown;
  label: string;
  schema: import('zod').ZodType<T, unknown>;
  disabled?: boolean;
  onApply(value: T): void;
  onDirtyChange(dirty: boolean): void;
}

export type RuleTextDraftProps<T> = Omit<RuleTextEditorProps<T>, 'value'> & { source: string };

export interface DisabledHintProps {
  hoverOnly?: boolean;
  reason?: string | undefined;
  children: React.ReactNode;
}

export interface ScanSettingsProps {
  mode: 'manual' | 'on-boot' | 'on-reconnect' | 'interval';
  allowManual?: boolean;
  interval: number;
  disabled?: boolean | undefined;
  onModeChange(mode: ScanSettingsProps['mode']): void;
  onIntervalChange(value: number): void;
}
