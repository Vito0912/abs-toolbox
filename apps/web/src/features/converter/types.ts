import type { z } from 'zod';
import type {
  conversionInputProfileSchema,
  conversionPolicySchema,
  conversionProfileSchema,
  conversionRunSchema,
  serverResponseSchema,
  libraryResponseSchema,
} from '@abs-toolbox/contracts/api';

export type InputProfile = z.infer<typeof conversionInputProfileSchema>;
export type OutputProfile = z.infer<typeof conversionProfileSchema>;
export type Policy = z.infer<typeof conversionPolicySchema>;
export type ConversionRun = z.infer<typeof conversionRunSchema>;
export type Server = z.infer<typeof serverResponseSchema>;
export type Library = z.infer<typeof libraryResponseSchema>;

export interface InputProfileFormProps {
  profiles: InputProfile[];
  onSaved(): void;
}

export interface OutputProfileFormProps {
  rssOptions?: boolean;
  profiles: OutputProfile[];
  onSaved(): void;
}

export interface PolicyRuleEditorProps {
  servers: Server[];
  inputProfiles: InputProfile[];
  outputProfiles: OutputProfile[];
  policies: Policy[];
  onSaved(): void;
}

export interface SimulationProps {
  servers: Server[];
  policies: Policy[];
}

export interface BackfillProps {
  servers: Server[];
  policies: Policy[];
}

export interface DeleteActionProps {
  name: string;
  description: string;
  disabled?: boolean;
  onDelete(): Promise<{ status: number; body?: unknown }>;
  onDeleted(): void;
}

export interface ConversionScanFormProps {
  settings: import('@abs-toolbox/contracts/api').ScanSchedule;
  onSaved(): void;
  onCancel(): void;
}
