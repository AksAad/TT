/**
 * MixpanelConnector
 *
 * Purpose: import product usage signals from Mixpanel's Insights query API.
 * Read-only adapter: queries only, no writes.
 *
 * Assumed response shape (documented; mapped defensively — anything that does
 * not match is skipped with a warning, never a crash):
 *
 *   POST https://mixpanel.com/api/query/insights
 *   {
 *     "computed_at": "2026-06-01T00:00:00Z",        // optional ISO timestamp
 *     "series": {
 *       "dau_wau_ratio":         { "<accountExternalId>": 0.42, ... },
 *       "feature_adoption_pct":  { "<accountExternalId>": 61,   ... },
 *       "sessions_30d":          { "<accountExternalId>": 118,  ... },
 *       "days_since_last_login": { "<accountExternalId>": 3,    ... }
 *     }
 *   }
 *
 * Signal accountId carries the EXTERNAL account id from Mixpanel; the
 * ingestion layer resolves it to an internal Verakis account via
 * Account.externalIds. metadata.externalAccountId records the same value
 * explicitly for auditability.
 */

import type { ConnectorAuthConfig, PluginManifest, Signal, SyncResult } from "@verakis/core";
import { BaseConnector } from "./base-connector";

const INSIGHTS_URL = "https://mixpanel.com/api/query/insights";

const PRODUCT_SIGNAL_TYPES = ["dau_wau_ratio", "feature_adoption_pct", "sessions_30d", "days_since_last_login"] as const;

interface MixpanelInsightsResponse {
  computed_at?: string;
  series?: Record<string, Record<string, unknown>>;
}

export class MixpanelConnector extends BaseConnector {
  readonly manifest: PluginManifest = {
    id: "mixpanel",
    name: "Mixpanel Connector",
    version: "1.0.0",
    author: "Verakis",
    kind: "connector",
    capabilities: ["signal-sync"],
  };

  protected requiredSecrets(): string[] {
    return ["projectId", "serviceAccount"];
  }

  protected async doSync(config: ConnectorAuthConfig, _cursor: string | null, acc: SyncResult): Promise<void> {
    // serviceAccount is "<username>:<secret>" per Mixpanel service account auth.
    const auth = Buffer.from(config.secrets.serviceAccount).toString("base64");

    const response = (await this.fetchJson(INSIGHTS_URL, {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        project_id: config.secrets.projectId,
        metrics: [...PRODUCT_SIGNAL_TYPES],
      }),
    })) as MixpanelInsightsResponse;

    const observedAt = typeof response.computed_at === "string" ? response.computed_at : new Date().toISOString();
    const series = response.series ?? {};

    for (const type of PRODUCT_SIGNAL_TYPES) {
      const perAccount = series[type];
      if (perAccount == null || typeof perAccount !== "object") {
        acc.warnings.push(`mixpanel: metric "${type}" missing from insights response`);
        continue;
      }
      for (const [externalAccountId, raw] of Object.entries(perAccount)) {
        if (typeof raw !== "number" || !Number.isFinite(raw)) {
          acc.warnings.push(`mixpanel: non-numeric value for "${type}" on account "${externalAccountId}" skipped`);
          continue;
        }
        const signal: Omit<Signal, "id" | "ingestedAt"> = {
          accountId: externalAccountId,
          type,
          value: raw,
          source: this.manifest.id,
          observedAt,
          metadata: { externalAccountId, externalSystem: "mixpanel" },
        };
        acc.signals.push(signal);
      }
    }
    acc.cursor = null; // Insights queries are snapshots; no pagination cursor.
  }
}
