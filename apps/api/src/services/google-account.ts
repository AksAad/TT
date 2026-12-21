/**
 * Owns the lifecycle of per-user Google OAuth tokens.
 * Callers ask for an access token; this service either returns the cached one
 * or transparently refreshes it via the refresh_token. When Google integration
 * is not configured (empty client id), `available()` returns false and the
 * routes that depend on Google return 503 with a recovery hint.
 *
 * Refresh failures are recorded on the token row so the SPA can surface a
 * "reconnect required" state instead of a generic 500. They are also surfaced
 * to an optional health observer so the connector_health snapshot reflects the
 * failure WITHOUT requiring the user to hit /probe first.
 *
 * Concurrency: getAccessToken is single-flighted per user. Without this guard
 * two concurrent EP2/EP3 requests that observe the same expired access token
 * would each call refreshAccessToken; Google may invalidate older refresh
 * tokens on rotation, surfacing as an opaque "invalid_grant" later. The mutex
 * coalesces concurrent callers onto a single refresh.
 */
import {
  GoogleClientConfig,
  googleEnabled,
  refreshAccessToken,
} from "../integrations/google";
import type { GoogleTokenRepository, StoredGoogleToken } from "../repositories/google-tokens";

export interface GoogleAccountSummary {
  connected: boolean;
  email: string | null;
  scopes: string[];
  expiresAt: string | null;
  /** Last refresh outcome — informs the UI reconnect prompt. */
  lastRefresh: {
    at: string | null;
    status: "ok" | "failed" | null;
    error: string | null;
  };
  /** True when token is present but most recent refresh failed (likely revoked). */
  needsReconnect: boolean;
}

/**
 * Optional sink for refresh-failure events. Allows the connector-health
 * service to record a snapshot the moment a refresh dies, instead of waiting
 * for the next /probe call. Kept as a callback (not a hard dependency) so the
 * GoogleAccountService can be unit-tested without a database.
 */
export type RefreshFailureObserver = (event: {
  userId: string;
  error: string;
}) => void | Promise<void>;

export class GoogleAccountService {
  private observers: RefreshFailureObserver[] = [];
  /** Per-user in-flight refresh promise — coalesces concurrent refreshes. */
  private inflight = new Map<string, Promise<string>>();

  constructor(private cfg: GoogleClientConfig, private tokens: GoogleTokenRepository) {}

  available(): boolean {
    return googleEnabled(this.cfg);
  }

  /** Register a hook fired on every refresh failure (after the row is updated). */
  onRefreshFailure(observer: RefreshFailureObserver): void {
    this.observers.push(observer);
  }

  async status(userId: string): Promise<GoogleAccountSummary> {
    if (!this.available()) {
      return {
        connected: false,
        email: null,
        scopes: [],
        expiresAt: null,
        lastRefresh: { at: null, status: null, error: null },
        needsReconnect: false,
      };
    }
    const t = await this.tokens.get(userId);
    if (!t) {
      return {
        connected: false,
        email: null,
        scopes: [],
        expiresAt: null,
        lastRefresh: { at: null, status: null, error: null },
        needsReconnect: false,
      };
    }
    return {
      connected: true,
      email: t.email,
      scopes: t.scope.split(/\s+/).filter(Boolean),
      expiresAt: t.expiresAt.toISOString(),
      lastRefresh: {
        at: t.lastRefreshAt?.toISOString() ?? null,
        status: t.lastRefreshStatus,
        error: t.lastRefreshError,
      },
      needsReconnect: t.lastRefreshStatus === "failed",
    };
  }

  async getStoredToken(userId: string): Promise<StoredGoogleToken | null> {
    return this.tokens.get(userId);
  }

  /**
   * Returns a live access token for the user. Refreshes if the cached token
   * is expired or expires within the next 60 seconds. On refresh failure the
   * error is recorded on the token row (so /status returns needsReconnect=true)
   * and the failure observer is notified, before re-throwing so callers get
   * a structured error.
   *
   * Concurrency safety: simultaneous calls for the same userId share a single
   * refresh promise. Different users do not block each other.
   */
  async getAccessToken(userId: string): Promise<string> {
    const existing = await this.tokens.get(userId);
    if (!existing) throw new Error("User has not connected their Google account");
    if (existing.expiresAt.getTime() > Date.now() + 60_000) return existing.accessToken;

    const pending = this.inflight.get(userId);
    if (pending) return pending;

    const promise = (async (): Promise<string> => {
      try {
        // Re-read inside the critical section in case a peer just refreshed.
        const fresh = await this.tokens.get(userId);
        if (fresh && fresh.expiresAt.getTime() > Date.now() + 60_000) {
          return fresh.accessToken;
        }
        if (!fresh) throw new Error("Google account disconnected");
        const refreshToken = fresh.refreshToken;
        const refreshed = await refreshAccessToken(this.cfg, refreshToken);
        if ((await this.tokens.get(userId))?.refreshToken !== refreshToken)
          throw new Error("Google connection changed during refresh.");
        await this.tokens.updateAccess(userId, refreshed.accessToken, refreshed.expiresAt);
        return refreshed.accessToken;
      } catch (err) {
        const msg = (err as Error).message;
        await this.tokens.recordRefreshFailure(userId, msg).catch(() => undefined);
        for (const obs of this.observers) {
          try {
            await obs({ userId, error: msg });
          } catch {
            // Observers must never mask the original refresh failure.
          }
        }
        throw new Error(`Google token refresh failed: ${msg}. Reconnect in Settings.`);
      } finally {
        this.inflight.delete(userId);
      }
    })();
    this.inflight.set(userId, promise);
    return promise;
  }
}
