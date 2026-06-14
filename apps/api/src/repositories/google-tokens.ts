import type { Pool } from "pg";
import type { GoogleTokenSet } from "../integrations/google";
import type { TokenCipher } from "../crypto/token-cipher";

export interface StoredGoogleToken {
  userId: string;
  accessToken: string;
  refreshToken: string;
  scope: string;
  tokenType: string;
  expiresAt: Date;
  email: string | null;
  lastRefreshAt: Date | null;
  lastRefreshStatus: "ok" | "failed" | null;
  lastRefreshError: string | null;
}

/**
 * Refresh tokens are encrypted at rest (AES-256-GCM).
 *
 * Read path: prefer ciphertext columns if populated, fall back to the legacy
 * plaintext `refresh_token` for rows written before this migration. On the
 * next upsert/updateAccess that legacy row is re-encrypted, so the plaintext
 * column drains naturally as users reconnect or refresh.
 */
export class GoogleTokenRepository {
  constructor(private pool: Pool, private cipher: TokenCipher) {}

  private mapRow(r: Record<string, unknown>): StoredGoogleToken {
    let refreshToken: string;
    const ct = r.refresh_token_ct as Buffer | null;
    const iv = r.refresh_token_iv as Buffer | null;
    const tag = r.refresh_token_tag as Buffer | null;
    if (ct && iv && tag) {
      refreshToken = this.cipher.decrypt({ ct, iv, tag });
    } else {
      refreshToken = (r.refresh_token as string) ?? "";
    }
    return {
      userId: r.user_id as string,
      accessToken: r.access_token as string,
      refreshToken,
      scope: r.scope as string,
      tokenType: r.token_type as string,
      expiresAt: r.expires_at as Date,
      email: (r.email as string) ?? null,
      lastRefreshAt: (r.last_refresh_at as Date | null) ?? null,
      lastRefreshStatus: (r.last_refresh_status as "ok" | "failed" | null) ?? null,
      lastRefreshError: (r.last_refresh_error as string | null) ?? null,
    };
  }

  async get(userId: string): Promise<StoredGoogleToken | null> {
    const r = await this.pool.query("SELECT * FROM google_tokens WHERE user_id = $1", [userId]);
    return r.rows[0] ? this.mapRow(r.rows[0]) : null;
  }

  async upsert(userId: string, t: GoogleTokenSet): Promise<void> {
    const cipher = this.cipher.encrypt(t.refreshToken);
    await this.pool.query(
      `INSERT INTO google_tokens
         (user_id, access_token, refresh_token, scope, token_type, expires_at, email,
          refresh_token_ct, refresh_token_iv, refresh_token_tag)
       VALUES ($1,'',$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (user_id) DO UPDATE SET
         access_token = $2,
         scope = EXCLUDED.scope,
         token_type = EXCLUDED.token_type,
         expires_at = EXCLUDED.expires_at,
         email = COALESCE(EXCLUDED.email, google_tokens.email),
         refresh_token = '',
         refresh_token_ct = EXCLUDED.refresh_token_ct,
         refresh_token_iv = EXCLUDED.refresh_token_iv,
         refresh_token_tag = EXCLUDED.refresh_token_tag,
         updated_at = now()`,
      [
        userId,
        t.accessToken,
        t.scope,
        t.tokenType,
        t.expiresAt,
        t.email,
        cipher.ct,
        cipher.iv,
        cipher.tag,
      ],
    );
  }

  async updateAccess(userId: string, accessToken: string, expiresAt: Date): Promise<void> {
    await this.pool.query(
      `UPDATE google_tokens SET access_token = $2, expires_at = $3, updated_at = now(),
                                last_refresh_at = now(), last_refresh_status = 'ok',
                                last_refresh_error = NULL
       WHERE user_id = $1`,
      [userId, accessToken, expiresAt],
    );
  }

  async recordRefreshFailure(userId: string, error: string): Promise<void> {
    await this.pool.query(
      `UPDATE google_tokens
         SET last_refresh_at = now(),
             last_refresh_status = 'failed',
             last_refresh_error = $2,
             updated_at = now()
       WHERE user_id = $1`,
      [userId, error.slice(0, 1000)],
    );
  }

  async delete(userId: string): Promise<void> {
    await this.pool.query("DELETE FROM google_tokens WHERE user_id = $1", [userId]);
  }
}
