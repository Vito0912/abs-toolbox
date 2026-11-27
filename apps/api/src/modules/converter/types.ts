export interface EvaluatePayload {
  serverId: string;
  libraryId: string;
  itemId: string;
}
export interface EncodePayload {
  runId: string;
  serverId: string;
  itemId: string;
  profileId: string;
}
export interface EmbedPayload {
  runId: string;
  serverId: string;
  itemId: string;
}

export interface BackfillInput {
  serverId: string;
  libraryId: string;
  policyId: string;
}

export interface BackfillPreview {
  scanned: number;
  wouldConvert: number;
  compliant: number;
  excluded: number;
  unavailable: number;
}
