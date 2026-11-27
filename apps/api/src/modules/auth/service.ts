import * as oidc from 'openid-client';
import { z } from 'zod';
import { newOpaqueToken } from '@abs-toolbox/database';
import type { AppPrincipal, SqliteAuthRepository } from '@abs-toolbox/database';
import type { AppConfig } from '../../config/index.js';
import type { LoginRedirect, LoginResult, RequestOriginContext } from './types.js';

const claimsSchema = z.object({
  sub: z.string().min(1),
  name: z.string().optional(),
  preferred_username: z.string().optional(),
  email: z.string().email().optional(),
});

export class AuthService {
  private configurationPromise: Promise<oidc.Configuration> | null = null;

  constructor(
    private readonly settings: AppConfig,
    private readonly repository: SqliteAuthRepository,
  ) {}

  get mode(): 'disabled' | 'oidc' {
    return this.settings.AUTH_MODE;
  }
  get secureCookies(): boolean {
    return new URL(this.settings.PUBLIC_URL).protocol === 'https:';
  }

  private configuration(): Promise<oidc.Configuration> {
    if (
      !this.settings.OIDC_ISSUER_URL ||
      !this.settings.OIDC_CLIENT_ID ||
      !this.settings.OIDC_CLIENT_SECRET
    ) {
      throw new Error('OIDC configuration is incomplete');
    }

    this.configurationPromise ??= oidc
      .discovery(
        new URL(this.settings.OIDC_ISSUER_URL),
        this.settings.OIDC_CLIENT_ID,
        this.settings.OIDC_CLIENT_SECRET,
      )
      .catch((error: unknown) => {
        this.configurationPromise = null;
        throw error;
      });

    return this.configurationPromise;
  }

  async login(): Promise<LoginRedirect> {
    const configuration = await this.configuration();
    const state = newOpaqueToken();
    const nonce = oidc.randomNonce();
    const codeVerifier = oidc.randomPKCECodeVerifier();
    const challenge = await oidc.calculatePKCECodeChallenge(codeVerifier);

    await this.repository.saveLoginState(state, codeVerifier, nonce);

    const url = oidc.buildAuthorizationUrl(configuration, {
      redirect_uri: new URL('/auth/callback', this.settings.PUBLIC_URL).href,
      scope: this.settings.OIDC_SCOPES,
      response_type: 'code',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state,
      nonce,
    });

    return { url: url.href, state };
  }

  async callback(currentUrl: URL, cookieState: string | undefined): Promise<LoginResult> {
    const returnedState = currentUrl.searchParams.get('state');

    if (!cookieState || !returnedState || cookieState !== returnedState) {
      throw new Error('OIDC login state did not match this browser');
    }

    const transaction = await this.repository.takeLoginState(returnedState);
    if (!transaction) {
      throw new Error('OIDC login state expired or was already used');
    }

    const configuration = await this.configuration();
    const tokens = await oidc.authorizationCodeGrant(configuration, currentUrl, {
      pkceCodeVerifier: transaction.codeVerifier,
      expectedState: returnedState,
      expectedNonce: transaction.nonce,
    });
    const claims = claimsSchema.parse(tokens.claims());
    if (!this.subjectAllowed(claims.sub))
      throw new Error('Account is not allowed to access Toolbox');
    const principal = await this.repository.upsertUser(
      this.settings.OIDC_ISSUER_URL ?? '',
      claims.sub,
      claims.name ?? claims.preferred_username ?? claims.email ?? claims.sub,
      claims.email ?? null,
    );
    const sessionToken = await this.repository.createSession(principal.id);

    return { sessionToken, principal };
  }

  async principal(sessionToken: string | undefined): Promise<AppPrincipal | null> {
    if (this.mode === 'disabled') {
      return { id: 'local-admin', displayName: 'Local Admin', email: null };
    }
    if (!sessionToken) {
      return null;
    }
    const principal = await this.repository.principalForSession(sessionToken);
    if (!principal || !this.subjectAllowed(await this.repository.userSubject(principal.id)))
      return null;
    return principal;
  }

  async logout(sessionToken: string | undefined): Promise<void> {
    if (sessionToken) {
      await this.repository.revokeSession(sessionToken);
    }
  }

  private subjectAllowed(subject: string | null): boolean {
    const subjects =
      this.settings.OIDC_ALLOWED_SUBJECTS?.split(',')
        .map((value) => value.trim())
        .filter(Boolean) ?? [];
    return subjects.length === 0 || (subject !== null && subjects.includes(subject));
  }

  allowedOrigin(origin: string | undefined, request?: RequestOriginContext): boolean {
    if (origin === new URL(this.settings.PUBLIC_URL).origin) {
      return true;
    }
    if (!origin || !request) {
      return false;
    }

    try {
      const parsed = new URL(origin);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== origin) {
        return false;
      }
      return (
        request.fetchSite === 'same-origin' || origin === `${request.protocol}://${request.host}`
      );
    } catch {
      return false;
    }
  }
}
