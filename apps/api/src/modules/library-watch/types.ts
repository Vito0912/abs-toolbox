import type { LibraryWatch, WatchMove, WatchUserState } from '@abs-toolbox/contracts/api';
import type { WatchBook } from '@abs-toolbox/automation/library-watch';
import type { SqliteLibraryWatchRepository } from '@abs-toolbox/database';
import type { AbsRestClient } from '@abs-toolbox/abs/rest';
export interface WatchConnections {
  adminRestClient(serverId: string): Promise<AbsRestClient>;
  userRestClient(serverId: string, userId: string): Promise<AbsRestClient>;
  userCaptureSettings(
    serverId: string,
  ): Promise<{ mode: 'disabled' | 'all' | 'selected'; selectedUserIds: string[] }>;
}

export interface WatchTransferContext {
  watcher: LibraryWatch;
  move: WatchMove;
  user: WatchUserState;
  target: WatchBook;
  admin: AbsRestClient;
  rest: AbsRestClient;
  repository: SqliteLibraryWatchRepository;
  canTransfer(): Promise<boolean>;
}
