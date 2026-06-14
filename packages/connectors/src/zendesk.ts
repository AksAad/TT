/**
 * ZendeskConnector
 *
 * Purpose: import support signals (open tickets, resolution time, CSAT) per
 * Zendesk organization. Read-only adapter: GET requests only.
 *
 * Auth: Zendesk API token scheme — Basic base64("<email>/token:<apiToken>").
 *
 * Flow: page through /api/v2/organizations.json (cursor = next_page URL),
 * then fetch each organization's tickets and translate them into the three
 * support signals. Per-organization ticket fetch failures are caught and
 * recorded as warnings so one broken organization never blocks the rest
 * (page-level failures still follow the BaseConnector abort policy).
 *
 * Assumed ticket shape (mapped defensively):
 *   { status, metric_set?: { full_resolution_time_in_minutes?: { business|calendar: number } },
 *     satisfaction_rating?: { score: "good"|"bad"|number } }
 *
 * Signal accountId carries the EXTERNAL organization id; the ingestion layer
 * resolves it via Account.externalIds.
 */

import type { ConnectorAuthConfig, PluginManifest, Signal, SyncResult } from "@verakis/core";
import { BaseConnector } from "./base-connector";

interface ZendeskOrganizationsResponse {
  organizations?: Array<{ id?: number | string; name?: string }>;
  next_page?: string | null;
}

interface ZendeskTicket {
  status?: string;
  updated_at?: string;
  metric_set?: { full_resolution_time_in_minutes?: { business?: number; calendar?: number } };
  satisfaction_rating?: { score?: unknown };
}

interface ZendeskTicketsResponse {
  tickets?: ZendeskTicket[];
}

const OPEN_STATUSES = new Set(["new", "open", "pending", "hold"]);

export class ZendeskConnector extends BaseConnector {
  readonly manifest: PluginManifest = {
    id: "zendesk",
    name: "Zendesk Connector",
    version: "1.0.0",
    author: "Verakis",
    kind: "connector",
    capabilities: ["signal-sync"],
  };

  protected requiredSecrets(): string[] {
    return ["subdomain", "email", "apiToken"];
  }

  protected async doSync(config: ConnectorAuthConfig, cursor: string | null, acc: SyncResult): Promise<void> {
    const base = `https://${config.secrets.subdomain}.zendesk.com`;
    const auth = Buffer.from(`${config.secrets.email}/token:${config.secrets.apiToken}`).toString("base64");
    const headers = { Authorization: `Basic ${auth}` };
    const observedAt = new Date().toISOString();

    let next: string | null = cursor ?? `${base}/api/v2/organizations.json`;
    while (next) {
      const page = (await this.fetchJson(next, { headers })) as ZendeskOrganizationsResponse;

      for (const org of page.organizations ?? []) {
        if (org.id == null) {
          acc.warnings.push("zendesk: skipped organization with no id");
          continue;
        }
        const orgId = String(org.id);
        try {
          const ticketsRes = (await this.fetchJson(
            `${base}/api/v2/organizations/${orgId}/tickets.json?include=metric_sets`,
            { headers },
          )) as ZendeskTicketsResponse;
          acc.signals.push(...this.toSignals(orgId, ticketsRes.tickets ?? [], observedAt));
        } catch (err) {
          // One broken organization must not block the rest of the page.
          const cause = err instanceof Error ? err.message : String(err);
          acc.warnings.push(`zendesk: failed to fetch tickets for organization ${orgId}: ${cause}`);
        }
      }

      next = page.next_page ?? null;
      acc.cursor = next;
    }
  }

  /** Pure translation of raw tickets into the three support signals. */
  private toSignals(orgId: string, tickets: ZendeskTicket[], observedAt: string): Omit<Signal, "id" | "ingestedAt">[] {
    const metadata = { externalAccountId: orgId, externalSystem: "zendesk" };
    const signals: Omit<Signal, "id" | "ingestedAt">[] = [];

    const openCount = tickets.filter((t) => OPEN_STATUSES.has(String(t.status ?? "").toLowerCase())).length;
    signals.push({ accountId: orgId, type: "open_ticket_count", value: openCount, source: this.manifest.id, observedAt, metadata });

    const resolutionMinutes = tickets
      .map((t) => t.metric_set?.full_resolution_time_in_minutes?.business ?? t.metric_set?.full_resolution_time_in_minutes?.calendar)
      .filter((m): m is number => typeof m === "number" && Number.isFinite(m));
    if (resolutionMinutes.length > 0) {
      const avgHours = resolutionMinutes.reduce((sum, m) => sum + m, 0) / resolutionMinutes.length / 60;
      signals.push({
        accountId: orgId,
        type: "avg_resolution_hours",
        value: Math.round(avgHours * 100) / 100,
        source: this.manifest.id,
        observedAt,
        metadata,
      });
    }

    const latestRated = [...tickets]
      .filter((t) => t.satisfaction_rating?.score !== undefined && t.satisfaction_rating?.score !== "offered" && t.satisfaction_rating?.score !== "unoffered")
      .sort((a, b) => String(b.updated_at ?? "").localeCompare(String(a.updated_at ?? "")))[0];
    const csat = latestRated ? this.csatValue(latestRated.satisfaction_rating?.score) : null;
    if (csat !== null) {
      signals.push({ accountId: orgId, type: "latest_csat", value: csat, source: this.manifest.id, observedAt, metadata });
    }

    return signals;
  }

  /** Maps Zendesk satisfaction scores onto the 1..5 CSAT scale used by the catalog. */
  private csatValue(score: unknown): number | null {
    if (typeof score === "number" && Number.isFinite(score)) return score;
    if (score === "good") return 5;
    if (score === "bad") return 1;
    return null;
  }
}
