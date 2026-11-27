import type { AppPrincipal } from '@abs-toolbox/database';

export interface LoginRedirect {
  url: string;
  state: string;
}

export interface LoginResult {
  sessionToken: string;
  principal: AppPrincipal;
}

export interface RequestOriginContext {
  host: string | undefined;
  protocol: string;
  fetchSite: string | undefined;
}
