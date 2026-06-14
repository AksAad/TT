/**
 * Connector health probing.
 *
 * State machine:
 *   connected    — most recent probe succeeded within threshold
 *   degraded     — probe succeeded but elevated latency, or last-success but
 *                  current sync_status is "failed" with retries pending
 *   failed       — last probe failed (auth, network, schema)
 *   disconnected — no credentials configured (e.g. Google never linked)
 *
 * Each probe persists a snapshot to connector_health so the UI has history
 * and so the notification system (Phase G) can detect transitions.
 */
import type { GoogleAccountService } from "./google-account";
import type { GoogleTokenRepository } from "../repositories/google-tokens";
import type { IntegrationRepository } from "../repositories/integrations";
import type {
  ConnectorHealthRepository,
  ConnectorHealthSnapshot,
  ConnectorState,
} from "../repositories/connector-health";

const LATENCY_DEGRADED_MS = 4000;

export interface ProbeOptions {
  userId: string;
}

export interface ConnectorHealthReport {
  connectorId: string;
  state: ConnectorState;
  latencyMs: number | null;
  detail: string;
  recovery: string | null;
  metadata: Record<string, unknown>;
}

export class ConnectorHealthService {
  constructor(
    private google: GoogleAccountService,
    private googleTokens: GoogleTokenRepository,
    private integrations: IntegrationRepository,
    private health: ConnectorHealthRepository,
  ) {
    // Wire the GoogleAccountService failure hook so refresh failures land in
    // connector_health immediately, without waiting for the next /probe call.
    // Otherwise the UI Settings page would show a stale "connected" snapshot
    // until the user clicked "Re-probe".
    this.google.onRefreshFailure(async ({ userId, error }) => {
      await this.health
        .record({
          connectorId: "google",
          userId,
          state: "failed",
          latencyMs: null,
          detail: error,
          recovery: "Reconnect Google: Settings → Connectors → Reconnect.",
          metadata: { source: "refresh_failure" },
        })
        .catch(() => undefined);
    });
  }

  async probeGoogle(userId: string): Promise<ConnectorHealthReport> {
    if (!this.google.available()) {
      const r: ConnectorHealthReport = {
        connectorId: "google",
        state: "disconnected",
        latencyMs: null,
        detail: "Google integration is not configured on the server.",
        recovery: "Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, then restart the API.",
        metadata: {},
      };
      await this.health.record({ ...r, userId });
      return r;
    }
    const stored = await this.googleTokens.get(userId);
    if (!stored) {
      const r: ConnectorHealthReport = {
        connectorId: "google",
        state: "disconnected",
        latencyMs: null,
        detail: "User has not linked a Google account.",
        recovery: "Go to Settings → Connectors → Connect Google.",
        metadata: {},
      };
      await this.health.record({ ...r, userId });
      return r;
    }
    if (stored.lastRefreshStatus === "failed") {
      const r: ConnectorHealthReport = {
        connectorId: "google",
        state: "failed",
        latencyMs: null,
        detail: stored.lastRefreshError ?? "Most recent token refresh failed.",
        recovery: "Reconnect Google: Settings → Connectors → Reconnect.",
        metadata: { lastRefreshAt: stored.lastRefreshAt?.toISOString() ?? null },
      };
      await this.health.record({ ...r, userId });
      return r;
    }
    const started = Date.now();
    try {
      // userinfo is the cheapest probe that exercises an access token. It
      // requires the openid+email scope, which we always request.
      const accessToken = await this.google.getAccessToken(userId);
      const res = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const latencyMs = Date.now() - started;
      if (!res.ok) {
        const text = await res.text();
        const r: ConnectorHealthReport = {
          connectorId: "google",
          state: "failed",
          latencyMs,
          detail: `userinfo probe returned ${res.status}: ${text.slice(0, 200)}`,
          recovery: "Reconnect Google.",
          metadata: { status: res.status },
        };
        await this.health.record({ ...r, userId });
        return r;
      }
      const r: ConnectorHealthReport = {
        connectorId: "google",
        state: latencyMs > LATENCY_DEGRADED_MS ? "degraded" : "connected",
        latencyMs,
        detail:
          latencyMs > LATENCY_DEGRADED_MS
            ? `Google API responded but latency is elevated (${latencyMs}ms).`
            : "Google API reachable, token valid.",
        recovery: null,
        metadata: { email: stored.email },
      };
      await this.health.record({ ...r, userId });
      return r;
    } catch (err) {
      const r: ConnectorHealthReport = {
        connectorId: "google",
        state: "failed",
        latencyMs: Date.now() - started,
        detail: (err as Error).message,
        recovery: "Check API logs; if persistent, reconnect Google.",
        metadata: {},
      };
      await this.health.record({ ...r, userId });
      return r;
    }
  }

  /**
   * For non-Google connectors we derive state from the last sync row instead
   * of a live probe — these connectors don't expose a free no-op endpoint.
   * Live probing is a future enhancement.
   */
  async probeIntegrations(userId: string | null): Promise<ConnectorHealthReport[]> {
    const all = await this.integrations.list();
    const out: ConnectorHealthReport[] = [];
    for (const it of all) {
      let state: ConnectorState;
      let detail: string;
      let recovery: string | null = null;
      if (!it.enabled) {
        state = "disconnected";
        detail = "Connector is disabled.";
      } else if (it.lastSyncStatus === "failed") {
        state = "failed";
        detail = it.lastSyncError ?? "Last sync failed.";
        recovery = "Re-run sync or re-enter credentials in Settings.";
      } else if (it.lastSyncStatus === "never") {
        state = "degraded";
        detail = "Connector is enabled but no sync has run yet.";
        recovery = "Trigger a sync from Settings → Integrations.";
      } else {
        state = "connected";
        detail = `Last sync ${it.lastSyncAt ? `at ${it.lastSyncAt}` : "succeeded"}.`;
      }
      const r: ConnectorHealthReport = {
        connectorId: it.connectorId,
        state,
        latencyMs: null,
        detail,
        recovery,
        metadata: { integrationId: it.id, name: it.name },
      };
      await this.health.record({ ...r, userId });
      out.push(r);
    }
    return out;
  }

  async listLatest(userId: string): Promise<ConnectorHealthSnapshot[]> {
    return this.health.latestForUser(userId);
  }
}
