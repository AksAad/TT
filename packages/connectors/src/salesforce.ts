/**
 * SalesforceConnector
 *
 * Purpose: import CRM accounts from Salesforce via the REST query API.
 * Read-only adapter: SOQL SELECT only, no writes to Salesforce.
 * Cursor: Salesforce's `nextRecordsUrl` (a relative path) is used verbatim as
 * the sync cursor, so incremental retries resume mid-result-set.
 */

import type { Account, ConnectorAuthConfig, PluginManifest, SyncResult } from "@verakis/core";
import { BaseConnector } from "./base-connector";

const SOQL = "SELECT Id, Name, Industry, BillingCountry FROM Account";

interface SalesforceQueryResponse {
  records?: Array<{
    Id?: string;
    Name?: string;
    Industry?: string | null;
    BillingCountry?: string | null;
  }>;
  done?: boolean;
  nextRecordsUrl?: string;
}

export class SalesforceConnector extends BaseConnector {
  readonly manifest: PluginManifest = {
    id: "salesforce",
    name: "Salesforce Connector",
    version: "1.0.0",
    author: "Verakis",
    kind: "connector",
    capabilities: ["account-sync", "contact-sync"],
  };

  protected requiredSecrets(): string[] {
    return ["instanceUrl", "accessToken"];
  }

  protected async doSync(config: ConnectorAuthConfig, cursor: string | null, acc: SyncResult): Promise<void> {
    const instanceUrl = config.secrets.instanceUrl.replace(/\/$/, "");
    const headers = { Authorization: `Bearer ${config.secrets.accessToken}` };

    let next: string | null = cursor ?? `/services/data/v59.0/query?q=${encodeURIComponent(SOQL)}`;
    if (!/^https:\/\/[a-z0-9.-]+\.my\.salesforce\.com$/i.test(instanceUrl)) throw new Error("Invalid Salesforce origin");
    const pages = new Set<string>();
    while (next) {
      if (!next.startsWith("/services/data/") || pages.has(next) || pages.size >= 500) throw new Error("Invalid Salesforce cursor");
      pages.add(next);
      const page = (await this.fetchJson(`${instanceUrl}${next}`, { headers })) as SalesforceQueryResponse;
      if (!Array.isArray(page.records)) throw new Error("Invalid Salesforce response");
      for (const record of page.records) {
        if (!record.Id || !record.Name) {
          acc.warnings.push(`salesforce: skipped Account record missing Id or Name`);
          continue;
        }
        const account: Partial<Account> = {
          name: record.Name,
          externalIds: { salesforce: record.Id },
          industry: record.Industry ?? null,
          geography: record.BillingCountry ?? null,
        };
        // Company-wide annual revenue does not describe the customer's subscription.
        acc.accounts.push(account);
      }
      next = page.done === false && page.nextRecordsUrl ? page.nextRecordsUrl : null;
      // Cursor advances only after the page is fully accumulated.
      acc.cursor = next;
    }
  }
}
