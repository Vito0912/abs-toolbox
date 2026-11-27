export interface ServerInput {
  name: string;
  url: string;
  adminApiToken: string;
}
export interface ServerUpdateInput {
  name: string;
  url: string;
  adminApiToken?: string | undefined;
}
export interface ServerTestResult {
  rest: boolean;
  adminIdentity: boolean;
  socket: boolean;
  libraries: number;
  error: string | null;
}

export interface OpenPlaybackSession {
  id: string;
  userId: string;
}

export type OpenSessionsReader = (serverId: string) => Promise<readonly OpenPlaybackSession[]>;

export interface PlaybackLogger {
  warn(context: { serverId: string; error: unknown }, message: string): void;
}

export type LibraryStateObserverFactory = (
  serverId: string,
) => import('@abs-toolbox/abs/rest').AbsItemReadObserver;
