export interface ReconciliationPayload {
  serverId: string;
}

export interface ScanServices {
  isConnected(serverId: string): boolean;
  conversions(serverId: string, ids: string[]): Promise<void>;
  smartLists(serverId: string, ids: string[], trigger: string): Promise<void>;
  libraryWatch(ids: string[]): Promise<void>;
}
