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

const SOQL = "SELECT Id, Name, Industry, AnnualRevenue, BillingCountry FROM Account";

interface SalesforceQueryResponse {
  records?: Array<{
    Id?: string;
    Name?: string;
    Industry?: string | null;
    AnnualRevenue?: number | null;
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
    while (next) {
      const page = (await this.fetchJson(`${instanceUrl}${next}`, { headers })) as SalesforceQueryResponse;
      for (const record of page.records ?? []) {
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
        if (typeof record.AnnualRevenue === "number") {
          // Unit translation only (annual -> monthly); not business logic.
          account.mrr = Math.round((record.AnnualRevenue / 12) * 100) / 100;
        }
        acc.accounts.push(account);
      }
      next = page.done === false && page.nextRecordsUrl ? page.nextRecordsUrl : null;
      // Cursor advances only after the page is fully accumulated.
      acc.cursor = next;
    }
  }
}
