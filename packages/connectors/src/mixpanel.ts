/** Read a saved Insights report grouped by external account ID. The series
 * names must match the product signal catalog. See docs/INTEGRATION_MATRIX.md. */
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
    return ["projectId", "bookmarkId", "serviceAccount"];
  }

  protected async doSync(config: ConnectorAuthConfig, _cursor: string | null, acc: SyncResult): Promise<void> {
    // serviceAccount is "<username>:<secret>" per Mixpanel service account auth.
    const auth = Buffer.from(config.secrets.serviceAccount).toString("base64");

    const params = new URLSearchParams({project_id: config.secrets.projectId, bookmark_id: config.secrets.bookmarkId});
    const response = await this.fetchJson(INSIGHTS_URL + "?" + params.toString(), {
      headers: { Authorization: "Basic " + auth },
    }) as MixpanelInsightsResponse;
    if (!response.series || typeof response.series !== "object") throw new Error("Expected Mixpanel series");
    const series = response.series;

    for (const type of PRODUCT_SIGNAL_TYPES) {
      const perAccount = series[type];
      if (perAccount == null || typeof perAccount !== "object") {
        acc.warnings.push(`mixpanel: metric "${type}" missing from insights response`);
        continue;
      }
      for (const [externalAccountId, raw] of Object.entries(perAccount)) {
        if (/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(externalAccountId)) {
          throw new Error("Group the Mixpanel report by account ID before syncing");
        }
        const point = typeof raw === "object" && raw !== null
          ? Object.entries(raw).filter(([date]) => /^\d{4}-\d{2}-\d{2}/.test(date) && Number.isFinite(Date.parse(date)))
              .sort(([a],[b]) => Date.parse(b) - Date.parse(a))[0]
          : undefined;
        const value = point ? point[1] : raw;
        const observedAt = point?.[0] ?? response.computed_at ?? new Date().toISOString();
        if (typeof value !== "number" || !Number.isFinite(value) || !Number.isFinite(Date.parse(observedAt))) {
          acc.warnings.push(`mixpanel: non-numeric value for "${type}" on account "${externalAccountId}" skipped`);
          continue;
        }
        const signal: Omit<Signal, "id" | "ingestedAt"> = {
          accountId: externalAccountId,
          type,
          value,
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
