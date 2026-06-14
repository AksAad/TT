/**
 * CsvConnector
 *
 * Purpose: offline import of accounts and signals from CSV content. No network.
 *
 * Usage: call loadCsv(content) to stage rows; the NEXT sync() call returns the
 * staged accounts and signals and clears the staging area (so repeated syncs
 * never duplicate data — re-stage to re-import).
 *
 * Columns:
 *   - required: account_name
 *   - optional account columns: industry, geography, plan_tier, mrr,
 *     renewal_date, champion_name, next_qbr_date, contract_size_band
 *   - signal columns: any header matching a signal catalog key
 *     (recognized via core's getSignalType), with optional observed_at
 *
 * Signal accountId carries the account_name as an external key; the ingestion
 * layer resolves it via Account.externalIds (externalIds.csv = account_name).
 *
 * Validation errors are reported per row with 1-based CSV row numbers
 * (header is row 1). Never silent: bad rows are skipped and reported.
 */

import { getSignalType } from "@verakis/core";
import type { Account, ConnectorAuthConfig, PluginManifest, Signal, SyncResult } from "@verakis/core";
import { BaseConnector } from "./base-connector";

const ACCOUNT_COLUMNS = new Set([
  "account_name",
  "industry",
  "geography",
  "plan_tier",
  "mrr",
  "renewal_date",
  "champion_name",
  "next_qbr_date",
  "contract_size_band",
  "observed_at",
]);

/**
 * Minimal robust CSV parser (RFC 4180 subset): quoted fields, escaped quotes
 * ("") inside quotes, commas and newlines inside quotes, CRLF/LF line endings.
 * No external dependencies by design.
 */
export function parseCsv(content: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;

  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };

  while (i < content.length) {
    const ch = content[i];
    if (inQuotes) {
      if (ch === '"') {
        if (content[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          inQuotes = false;
          i += 1;
        }
      } else {
        field += ch;
        i += 1;
      }
    } else if (ch === '"' && field === "") {
      inQuotes = true;
      i += 1;
    } else if (ch === ",") {
      endField();
      i += 1;
    } else if (ch === "\r" && content[i + 1] === "\n") {
      endRow();
      i += 2;
    } else if (ch === "\n" || ch === "\r") {
      endRow();
      i += 1;
    } else {
      field += ch;
      i += 1;
    }
  }
  if (field !== "" || row.length > 0) endRow();

  // Drop fully empty trailing rows (common with trailing newlines).
  return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
}

export class CsvConnector extends BaseConnector {
  readonly manifest: PluginManifest = {
    id: "csv",
    name: "CSV Import Connector",
    version: "1.0.0",
    author: "Verakis",
    kind: "connector",
    capabilities: ["account-sync", "signal-sync"],
  };

  private stagedAccounts: Partial<Account>[] = [];
  private stagedSignals: Omit<Signal, "id" | "ingestedAt">[] = [];

  protected requiredSecrets(): string[] {
    return []; // Offline connector: no credentials.
  }

  /**
   * Parses and stages CSV content. Returns the number of successfully staged
   * data rows plus every validation problem with its row number.
   */
  loadCsv(content: string): { rows: number; errors: string[] } {
    const errors: string[] = [];
    const table = parseCsv(content);
    if (table.length === 0) {
      return { rows: 0, errors: ["CSV is empty"] };
    }

    const headers = table[0].map((h) => h.trim());
    if (!headers.includes("account_name")) {
      return { rows: 0, errors: ['Missing required header "account_name"'] };
    }

    // Classify columns once: account columns, signal columns (catalog keys), unknown.
    const signalColumns: string[] = [];
    for (const header of headers) {
      if (ACCOUNT_COLUMNS.has(header)) continue;
      if (getSignalType(header)) {
        signalColumns.push(header);
      } else {
        errors.push(`Unknown column "${header}" ignored (not an account column or signal catalog key)`);
      }
    }

    let staged = 0;
    for (let r = 1; r < table.length; r++) {
      const rowNumber = r + 1; // 1-based, header is row 1
      const cells = table[r];
      const get = (column: string): string => {
        const idx = headers.indexOf(column);
        return idx >= 0 ? (cells[idx] ?? "").trim() : "";
      };

      const name = get("account_name");
      if (name === "") {
        errors.push(`Row ${rowNumber}: account_name is required`);
        continue;
      }

      const rowErrors: string[] = [];
      const account: Partial<Account> = { name, externalIds: { csv: name } };

      const optionalString = (column: string, key: "industry" | "geography" | "planTier" | "contractSizeBand" | "championName" | "renewalDate" | "nextQbrDate") => {
        const value = get(column);
        if (value !== "") account[key] = value;
      };
      optionalString("industry", "industry");
      optionalString("geography", "geography");
      optionalString("plan_tier", "planTier");
      optionalString("contract_size_band", "contractSizeBand");
      optionalString("champion_name", "championName");
      optionalString("renewal_date", "renewalDate");
      optionalString("next_qbr_date", "nextQbrDate");

      const mrrRaw = get("mrr");
      if (mrrRaw !== "") {
        const mrr = Number(mrrRaw);
        if (Number.isFinite(mrr)) account.mrr = mrr;
        else rowErrors.push(`Row ${rowNumber}: mrr "${mrrRaw}" is not a number`);
      }

      const observedAt = get("observed_at") !== "" ? get("observed_at") : new Date().toISOString();
      const signals: Omit<Signal, "id" | "ingestedAt">[] = [];
      for (const column of signalColumns) {
        const raw = get(column);
        if (raw === "") continue;
        const value = Number(raw);
        if (!Number.isFinite(value)) {
          rowErrors.push(`Row ${rowNumber}: signal "${column}" value "${raw}" is not a number`);
          continue;
        }
        signals.push({
          accountId: name,
          type: column,
          value,
          source: "csv",
          observedAt,
          metadata: { externalAccountId: name, csvRow: rowNumber },
        });
      }

      errors.push(...rowErrors);
      if (rowErrors.length > 0) continue; // Reject the whole row; partial rows would hide problems.

      this.stagedAccounts.push(account);
      this.stagedSignals.push(...signals);
      staged += 1;
    }

    return { rows: staged, errors };
  }

  protected async doSync(_config: ConnectorAuthConfig, _cursor: string | null, acc: SyncResult): Promise<void> {
    acc.accounts.push(...this.stagedAccounts);
    acc.signals.push(...this.stagedSignals);
    acc.cursor = null;
    // Clear staging so repeated syncs never duplicate imports.
    this.stagedAccounts = [];
    this.stagedSignals = [];
  }
}
