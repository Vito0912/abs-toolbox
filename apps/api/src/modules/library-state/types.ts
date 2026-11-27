import type { AbsRestClient } from '@abs-toolbox/abs/rest';
export interface LibraryStateConnections {
  adminRestClient(serverId: string): Promise<AbsRestClient>;
}
