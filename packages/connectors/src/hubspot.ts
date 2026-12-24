/**
 * HubSpotConnector
 *
 * Purpose: import companies from HubSpot CRM v3 as Verakis accounts.
 * Read-only adapter: GET requests only.
 * Cursor: HubSpot's paging `after` token.
 */

import type { Account, ConnectorAuthConfig, PluginManifest, SyncResult } from "@verakis/core";
import { BaseConnector } from "./base-connector";

const BASE_URL = "https://api.hubapi.com/crm/v3/objects/companies";
const PROPERTIES = "name,industry,country,hs_object_id";

interface HubSpotCompaniesResponse {
  results?: Array<{
    id?: string;
    properties?: {
      name?: string | null;
      industry?: string | null;
      country?: string | null;
      hs_object_id?: string | null;
    };
  }>;
  paging?: { next?: { after?: string } };
}

export class HubSpotConnector extends BaseConnector {
  readonly manifest: PluginManifest = {
    id: "hubspot",
    name: "HubSpot Connector",
    version: "1.0.0",
    author: "Verakis",
    kind: "connector",
    capabilities: ["account-sync"],
  };

  protected requiredSecrets(): string[] {
    return ["accessToken"];
  }

  protected async doSync(config: ConnectorAuthConfig, cursor: string | null, acc: SyncResult): Promise<void> {
    const headers = { Authorization: `Bearer ${config.secrets.accessToken}` };

    let after: string | null = cursor;
    const pages = new Set<string | null>();
    do {
      if (pages.has(after) || pages.size >= 500) throw new Error("Invalid HubSpot cursor");
      pages.add(after);
      const params = new URLSearchParams({ limit: "100", properties: PROPERTIES });
      if (after) params.set("after", after);
      const page = (await this.fetchJson(`${BASE_URL}?${params.toString()}`, { headers })) as HubSpotCompaniesResponse;

      if (!Array.isArray(page.results)) throw new Error("Invalid HubSpot response");
      for (const company of page.results) {
        const props = company.properties ?? {};
        const externalId = props.hs_object_id ?? company.id;
        if (!externalId || !props.name) {
          acc.warnings.push("hubspot: skipped company missing id or name");
          continue;
        }
        const account: Partial<Account> = {
          name: props.name,
          externalIds: { hubspot: externalId },
          industry: props.industry ?? null,
          geography: props.country ?? null,
        };
        acc.accounts.push(account);
      }

      after = page.paging?.next?.after ?? null;
      acc.cursor = after;
    } while (after);
  }
}
