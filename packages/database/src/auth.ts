import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { DB } from './db.generated.js';
import type { AppPrincipal, OidcLoginState } from './types.js';

export function hashOpaqueToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function newOpaqueToken(): string {
  return randomBytes(32).toString('base64url');
}

export class SqliteAuthRepository {
  constructor(private readonly db: Kysely<DB>) {}

  async userSubject(id: string): Promise<string | null> {
    const user = await this.db
      .selectFrom('app_users')
      .select('subject')
      .where('id', '=', id)
      .executeTakeFirst();
    return user?.subject ?? null;
  }

  async saveLoginState(state: string, codeVerifier: string, nonce: string): Promise<void> {
    const now = new Date();
    await this.db
      .insertInto('oidc_login_states')
      .values({
        state_hash: hashOpaqueToken(state),
        code_verifier: codeVerifier,
        nonce,
        expires_at: new Date(now.getTime() + 10 * 60_000).toISOString(),
        created_at: now.toISOString(),
      })
      .execute();
  }

  async takeLoginState(state: string): Promise<OidcLoginState | null> {
    const stateHash = hashOpaqueToken(state);

    return this.db.transaction().execute(async (transaction) => {
      const row = await transaction
        .selectFrom('oidc_login_states')
        .selectAll()
        .where('state_hash', '=', stateHash)
        .executeTakeFirst();
      await transaction
        .deleteFrom('oidc_login_states')
        .where('state_hash', '=', stateHash)
        .execute();

      if (!row || row.expires_at <= new Date().toISOString()) {
        return null;
      }
      return { codeVerifier: row.code_verifier, nonce: row.nonce };
    });
  }

  async upsertUser(
    issuer: string,
    subject: string,
    displayName: string,
    email: string | null,
  ): Promise<AppPrincipal> {
    const id = randomUUID();
    await this.db
      .insertInto('app_users')
      .values({
        id,
        issuer,
        subject,
        display_name: displayName,
        email,
        created_at: new Date().toISOString(),
      })
      .onConflict((conflict) =>
        conflict.columns(['issuer', 'subject']).doUpdateSet({ display_name: displayName, email }),
      )
      .execute();

    const row = await this.db
      .selectFrom('app_users')
      .select(['id', 'display_name', 'email'])
      .where('issuer', '=', issuer)
      .where('subject', '=', subject)
      .executeTakeFirstOrThrow();

    return { id: row.id ?? '', displayName: row.display_name, email: row.email };
  }

  async createSession(userId: string): Promise<string> {
    const token = newOpaqueToken();
    const now = new Date();

    await this.db
      .insertInto('auth_sessions')
      .values({
        token_hash: hashOpaqueToken(token),
        app_user_id: userId,
        expires_at: new Date(now.getTime() + 30 * 24 * 60 * 60_000).toISOString(),
        created_at: now.toISOString(),
      })
      .execute();

    return token;
  }

  async principalForSession(token: string): Promise<AppPrincipal | null> {
    const row = await this.db
      .selectFrom('auth_sessions')
      .innerJoin('app_users', 'app_users.id', 'auth_sessions.app_user_id')
      .select(['app_users.id', 'app_users.display_name', 'app_users.email'])
      .where('auth_sessions.token_hash', '=', hashOpaqueToken(token))
      .where('auth_sessions.expires_at', '>', new Date().toISOString())
      .executeTakeFirst();

    return row ? { id: row.id ?? '', displayName: row.display_name, email: row.email } : null;
  }

  async revokeSession(token: string): Promise<void> {
    await this.db
      .deleteFrom('auth_sessions')
      .where('token_hash', '=', hashOpaqueToken(token))
      .execute();
  }
}
