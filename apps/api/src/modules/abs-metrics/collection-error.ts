import { AbsRestError, AbsRestPayloadError } from '@abs-toolbox/abs/rest';

export function collectionError(error: unknown): string {
  if (error instanceof AbsRestPayloadError) {
    return `ABS ${error.operation} returned unsupported data: ${error.issues.slice(0, 3).join('; ')}.`;
  }
  if (error instanceof AbsRestError) {
    return error.status === 0
      ? `ABS ${error.operation} could not be reached.`
      : `ABS ${error.operation} failed (HTTP ${error.status}).`;
  }
  return 'ABS metrics processing failed unexpectedly.';
}
