import type { z } from 'zod';
import type {
  serverInputSchema,
  serverTestResponseSchema,
  serverResponseSchema,
} from '@abs-toolbox/contracts/api';

export type ServerFormValues = z.infer<typeof serverInputSchema>;
export type ServerTestResult = z.infer<typeof serverTestResponseSchema>;
export type Server = z.infer<typeof serverResponseSchema>;

export interface UserCaptureProps {
  server: Server;
}

export interface UserCaptureDraft {
  mode: 'disabled' | 'all' | 'selected';
  selectedUserIds: string[];
}

export interface ServerEditFormProps {
  server: Server;
  onSaved: () => void;
  onCancel: () => void;
}

export interface ServerFormProps {
  onCancel?: () => void;
  onSaved?: () => void;
}
