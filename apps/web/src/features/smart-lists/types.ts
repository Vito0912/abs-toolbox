import type { SmartPredicate, SmartRule } from '@abs-toolbox/automation/smart-lists';
import type { z } from 'zod';
import type {
  filterDataResponseSchema,
  smartListPreviewResponseSchema,
  smartListResponseSchema,
} from '@abs-toolbox/contracts/api';

export type RulePath = number[];
export type RuleField = SmartPredicate['field'];
export type LibraryFilterValues = z.infer<typeof filterDataResponseSchema>;
export type SmartListPreview = z.infer<typeof smartListPreviewResponseSchema>;
export type SmartListSummary = z.infer<typeof smartListResponseSchema>;
export interface RuleNodeEditorProps {
  node: SmartRule;
  path: RulePath;
  values: LibraryFilterValues | null;
  unavailableReason?: string | undefined;
  update: (path: RulePath, next: SmartRule) => void;
  remove: (path: RulePath) => void;
}
export interface ValuePickerProps {
  value: string;
  options: string[];
  references?: Array<{ id: string; name: string }> | undefined;
  label: string;
  disabled?: boolean;
  onSelect: (value: string, valueId?: string) => void;
}

export interface ValuePickerDraft {
  baseValue: string;
  query: string;
}
