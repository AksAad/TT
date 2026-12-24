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

import { getSignalType, listSignalTypes } from "@verakis/core";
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
  "zendesk_id",
  "mixpanel_id",
]);

export function csvFields(): string[] {
  return [...ACCOUNT_COLUMNS, ...listSignalTypes().map(s => s.key)];
}

function validDate(value: string, time = false): boolean {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !(time && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value))) return false;
  const day = value.slice(0,10);
  return day.slice(0,4) !== "0000" && Number.isFinite(Date.parse(value)) &&
    Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10) === day;
}

function validSignal(column: string, value: number): boolean {
  if (!Number.isFinite(value)) return false;
  if (column === "nps") return value >= -100 && value <= 100;
  if (column === "latest_csat") return value >= 1 && value <= 5;
  if (column === "feature_adoption_pct") return value >= 0 && value <= 100;
  if (column === "dau_wau_ratio") return value >= 0 && value <= 1;
  if (column === "champion_change") return value === 0 || value === 1;
  return column === "renewal_days" || value >= 0;
}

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
  let i = content.charCodeAt(0) === 0xfeff ? 1 : 0;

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
          if (i < content.length && !/[,\n\r]/.test(content[i])) throw new Error("Unexpected text after closing quote");
        }
      } else {
        field += ch;
        i += 1;
      }
    } else if (ch === '"' && field === "") {
      inQuotes = true;
      i += 1;
    } else if (ch === '"') {
      throw new Error("Unexpected quote in unquoted field");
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
  if (inQuotes) throw new Error("Missing closing quote");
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
  loadCsv(content: string, mapping?: string[]): { rows: number; errors: string[] } {
    this.stagedAccounts = [];
    this.stagedSignals = [];
    const errors: string[] = [];
    let table: string[][];
    try { table = parseCsv(content); }
    catch (e) { return { rows: 0, errors: [(e as Error).message] }; }
    if (table.length === 0) {
      return { rows: 0, errors: ["CSV is empty"] };
    }

    const headers = mapping ?? table[0].map((h) => h.trim());
    if (table.length === 1) return {rows:0, errors:["Add at least one customer row"]};
    if (headers.length !== table[0].length) return { rows:0, errors:["Map every column or choose Skip"] };
    const selected = headers.filter(Boolean);
    if (new Set(selected).size !== selected.length) return {rows:0, errors:["Map each destination field only once"]};
    if (!headers.includes("account_name")) {
      return { rows: 0, errors: ['Missing required header "account_name"'] };
    }

    // Classify columns once: account columns, signal columns (catalog keys), unknown.
    const signalColumns: string[] = [];
    for (const header of headers) {
      if (!header || ACCOUNT_COLUMNS.has(header)) continue;
      if (getSignalType(header)) {
        signalColumns.push(header);
      } else {
        errors.push(`Unknown column "${header}" ignored (not an account column or signal catalog key)`);
      }
    }

    let staged = 0;
    const ids = new Map<string, string>();
    const accounts = new Map<string, string>();
    for (let r = 1; r < table.length; r++) {
      const rowNumber = r + 1; // 1-based, header is row 1
      const cells = table[r];
      if (cells.length !== headers.length) {
        errors.push("Row "+rowNumber+": column count does not match the header");
        continue;
      }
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
      for (const key of ["zendesk","mixpanel"]) {
        const id = get(key+"_id");
        if (!id) continue;
        const ref = key+":"+id;
        const owner = key+":"+name.toLowerCase();
        if ((ids.has(ref) && ids.get(ref) !== owner) || (accounts.has(owner) && accounts.get(owner) !== ref))
          rowErrors.push("Row "+rowNumber+": conflicting "+key+" account mapping");
        ids.set(ref, owner);
        accounts.set(owner, ref);
        account.externalIds![key] = id;
      }
      for (const key of ["renewal_date", "next_qbr_date", "observed_at"]) {
        if (!validDate(get(key), key === "observed_at")) rowErrors.push("Row "+rowNumber+": invalid "+key);
      }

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
        if (/^\d{1,12}(?:\.\d{1,2})?$/.test(mrrRaw)) account.mrr = mrr;
        else rowErrors.push(`Row ${rowNumber}: mrr "${mrrRaw}" is not a number`);
      }

      const observedAt = get("observed_at") !== "" ? get("observed_at") : new Date().toISOString();
      const signals: Omit<Signal, "id" | "ingestedAt">[] = [];
      for (const column of signalColumns) {
        const raw = get(column);
        if (raw === "") continue;
        const value = Number(raw);
        if (!/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw) || !validSignal(column, value)) {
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
