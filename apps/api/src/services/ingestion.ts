/**
 * Ingestion: applies connector SyncResults to the unified account model,
 * publishes SignalReceived events, and triggers rescoring.
 * Partial progress is preserved — a failing row never discards prior rows.
 */
import { createEvent, EventBus, EventTypes, getSignalType, Signal, SyncResult } from "@verakis/core";
import type { AccountRepository } from "../repositories/accounts";
import type { SignalRepository } from "../repositories/signals";
import type { ScoringApplicationService } from "./domain-services";

export interface IngestionSummary {
  accounts: number;
  signals: number;
  rescored: number;
  warnings: string[];
}

export class IngestionService {
  constructor(
    private accounts: AccountRepository,
    private signals: SignalRepository,
    private scoring: ScoringApplicationService,
    private events: EventBus
  ) {}

  async apply(result: SyncResult, source: string): Promise<IngestionSummary> {
    const warnings = [...result.warnings];
    const nameToId = new Map<string, string>();
    let accountCount = 0;

    for (const partial of result.accounts) {
      try {
        const account = await this.accounts.upsert(partial);
        if (partial.name) nameToId.set(partial.name.toLowerCase(), account.id);
        accountCount++;
      } catch (err) {
        warnings.push(`Account "${partial.name ?? "?"}" failed: ${(err as Error).message}`);
      }
    }

    let signalCount = 0;
    const touched = new Set<string>();
    for (const s of result.signals) {
      try {
        const accountId = await this.resolveAccountId(s, nameToId);
        if (!accountId) {
          warnings.push(`Signal ${s.type} skipped: account not found (${JSON.stringify(s.metadata?.accountRef ?? s.accountId)})`);
          continue;
        }
        if (!getSignalType(s.type)) {
          warnings.push(`Signal type "${s.type}" not in catalog; skipped`);
          continue;
        }
        await this.signals.insert({ ...s, accountId, source });
        touched.add(accountId);
        signalCount++;
      } catch (err) {
        warnings.push(`Signal ${s.type} failed: ${(err as Error).message}`);
      }
    }

    let rescored = 0;
    for (const accountId of touched) {
      await this.events.publish(createEvent(EventTypes.SignalReceived, { accountId, source }));
      try {
        await this.scoring.recalculate(accountId);
        rescored++;
      } catch (err) {
        warnings.push(`Rescore failed for account ${accountId}: ${(err as Error).message}`);
      }
    }

    return { accounts: accountCount, signals: signalCount, rescored, warnings };
  }

  /**
   * Connectors reference accounts either by internal id, or by name via
   * metadata.accountRef (CSV and signal-only connectors).
   */
  private async resolveAccountId(
    s: Omit<Signal, "id" | "ingestedAt">,
    nameToId: Map<string, string>
  ): Promise<string | null> {
    if (s.accountId && /^[0-9a-f-]{36}$/i.test(s.accountId)) {
      const existing = await this.accounts.get(s.accountId);
      if (existing) return existing.id;
    }
    const ref = (s.metadata?.accountRef as string) ?? s.accountId;
    if (!ref) return null;
    const cached = nameToId.get(ref.toLowerCase());
    if (cached) return cached;
    const { items } = await this.accounts.list({ search: ref, pageSize: 1 });
    return items.find((a) => a.name.toLowerCase() === ref.toLowerCase())?.id ?? items[0]?.id ?? null;
  }
}
