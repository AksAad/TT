/**
 * BaseConnector
 *
 * Purpose: shared guard rails for every Verakis connector.
 * Responsibilities: configuration lifecycle (connect/disconnect/validate),
 * sync error wrapping, and partial-progress preservation.
 * Dependencies: @verakis/core contracts only. Connectors are pure adapters —
 * they translate external data into core shapes and contain NO business logic.
 *
 * Partial-progress policy (documented choice): subclasses accumulate results
 * page by page into a shared accumulator and advance the cursor only after a
 * page completes. When a page fails mid-sync, BaseConnector ABORTS the
 * remaining pages and returns everything accumulated so far, with the error
 * recorded in `warnings` and the cursor pointing at the last successful page
 * so a retry resumes where it left off. Aborting (instead of skipping ahead)
 * keeps cursor semantics simple and avoids gaps in paginated APIs. If nothing
 * at all was synced, the error is surfaced as Errors.integrationFailure —
 * never a silent failure.
 *
 * Secrets are held in memory only while connected and are never logged.
 */

import { Errors } from "@verakis/core";
import type {
  ConnectorAuthConfig,
  ConnectorPlugin,
  HealthCheckResult,
  PluginManifest,
  SyncResult,
} from "@verakis/core";

export interface BaseConnectorOptions {
  /** Injectable fetch implementation for tests. Defaults to global fetch (Node 20+). */
  fetchImpl?: typeof fetch;
}

export abstract class BaseConnector implements ConnectorPlugin {
  abstract readonly manifest: PluginManifest;

  protected config: ConnectorAuthConfig | null = null;
  protected fetchImpl: typeof fetch;

  constructor(options: BaseConnectorOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  /** Secret keys this connector requires. Empty array for offline connectors. */
  protected abstract requiredSecrets(): string[];

  /**
   * Connector-specific sync. Implementations push accounts/signals into `acc`
   * page by page and update `acc.cursor` after each successful page. Any throw
   * is handled by BaseConnector.sync per the partial-progress policy above.
   */
  protected abstract doSync(config: ConnectorAuthConfig, cursor: string | null, acc: SyncResult): Promise<void>;

  async connect(config: ConnectorAuthConfig): Promise<void> {
    const check = await this.validate(config);
    if (!check.valid) {
      // Error messages name the missing keys, never the secret values.
      throw Errors.validation(`Connector "${this.manifest.id}" configuration invalid`, { problems: check.errors });
    }
    this.config = config;
  }

  async disconnect(): Promise<void> {
    this.config = null;
  }

  async validate(config: ConnectorAuthConfig): Promise<{ valid: boolean; errors: string[] }> {
    const errors: string[] = [];
    for (const key of this.requiredSecrets()) {
      const value = config?.secrets?.[key];
      if (typeof value !== "string" || value.trim() === "") {
        errors.push(`Missing required secret: ${key}`);
      }
    }
    return { valid: errors.length === 0, errors };
  }

  async sync(cursor: string | null): Promise<SyncResult> {
    if (!this.config) {
      throw Errors.integrationFailure(this.manifest.id, "sync() called before connect()");
    }
    const acc: SyncResult = { accounts: [], signals: [], cursor, warnings: [] };
    try {
      await this.doSync(this.config, cursor, acc);
      return acc;
    } catch (err) {
      const cause = err instanceof Error ? err.message : String(err);
      if (acc.accounts.length > 0 || acc.signals.length > 0) {
        // Preserve partial progress; surface the failure visibly in warnings.
        acc.warnings.push(
          `Sync aborted after partial progress (${acc.accounts.length} accounts, ${acc.signals.length} signals): ${cause}. ` +
            `Retry from cursor "${acc.cursor ?? "start"}".`,
        );
        return acc;
      }
      throw Errors.integrationFailure(this.manifest.id, cause);
    }
  }

  async healthCheck(): Promise<HealthCheckResult> {
    return this.config
      ? { healthy: true, message: `Connector "${this.manifest.id}" is configured.` }
      : { healthy: false, message: `Connector "${this.manifest.id}" is not connected. Call connect() with valid credentials.` };
  }

  /** Fetches JSON and fails loudly with status context. Never logs headers or secrets. */
  protected async fetchJson(url: string, init?: RequestInit): Promise<unknown> {
    const read = () => this.fetchImpl(url, { ...init, redirect:"error", signal:AbortSignal.timeout(15000) });
    let res = await read();
    if ([502,503,504].includes(res.status) && (!init?.method || init.method === "GET")) {
      await res.body?.cancel();
      await new Promise(resolve => setTimeout(resolve, 350));
      res = await read();
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText} from ${redactUrl(url)}`);
    }
    return res.json();
  }
}

/** Strips query strings so tokens embedded in URLs never reach logs or errors. */
function redactUrl(url: string): string {
  const idx = url.indexOf("?");
  return idx === -1 ? url : `${url.slice(0, idx)}?<redacted>`;
}
