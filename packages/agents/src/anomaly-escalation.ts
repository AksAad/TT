/**
 * AnomalyEscalationAgent (agent-spec.md: Agent 3)
 *
 * Purpose: detect sudden account deterioration and escalate with full context.
 * Triggers: SignalReceived events (continuous) plus a 15-minute schedule that
 * sweeps all red accounts as a safety net.
 *
 * Detected anomalies:
 *   - Champion departure: champion_change signal value === 1 (critical)
 *   - P1 support spike: open_ticket_count rose with metadata.priority "P1" (critical)
 *   - Usage collapse: sessions_30d dropped more than 60% vs previous (high)
 *   - NPS decline: nps dropped 20+ points vs previous (high)
 */

import { createEvent, EventTypes, RISK_THRESHOLDS } from "@verakis/core";
import type { AgentContext, AgentPlugin, AgentResult, AgentRun, AuditLog, Signal } from "@verakis/core";
import type { AgentConfig } from "./config";
import { agentManifest, bestEffortRollback, buildAudit, publishAgentCompleted, requireServices } from "./support";

interface Detection {
  reason: string;
  severity: "high" | "critical";
  context: Record<string, unknown>;
}

export class AnomalyEscalationAgent implements AgentPlugin {
  readonly manifest = agentManifest("anomaly-escalation", "Anomaly Escalation Agent", ["escalation"]);
  readonly schedule = "*/15 * * * *";
  readonly subscribesTo = [EventTypes.SignalReceived];

  constructor(private readonly _config: AgentConfig) {}

  async validate(ctx: AgentContext): Promise<{ valid: boolean; errors: string[] }> {
    const errors = requireServices(ctx, ["accounts", "signals", "scoring", "escalations"]);
    return { valid: errors.length === 0, errors };
  }

  async execute(ctx: AgentContext): Promise<AgentResult> {
    const accountIds = await this.targetAccountIds(ctx);
    const escalations: Array<{ accountId: string; reason: string; severity: string }> = [];

    for (const accountId of accountIds) {
      const signals = await ctx.services.signals.latestForAccount(accountId);
      const detections = await this.detect(ctx, accountId, signals);
      if (detections.length === 0) continue;

      const account = await ctx.services.accounts.get(accountId);
      for (const detection of detections) {
        await ctx.services.escalations.escalate({
          accountId,
          reason: detection.reason,
          severity: detection.severity,
          context: { ...detection.context, account },
        });
        await ctx.events.publish(
          createEvent(
            EventTypes.AnomalyEscalated,
            { agentId: this.manifest.id, accountId, reason: detection.reason, severity: detection.severity },
            ctx.now,
          ),
        );
        escalations.push({ accountId, reason: detection.reason, severity: detection.severity });
      }
    }

    const result: AgentResult = {
      summary: `Anomaly scan inspected ${accountIds.length} accounts and raised ${escalations.length} escalations.`,
      outputs: { inspectedAccountIds: accountIds, escalations },
      itemsProcessed: accountIds.length,
    };

    await publishAgentCompleted(ctx, this.manifest.id, result);
    return result;
  }

  /** Event-triggered runs inspect the accounts named in the payload; scheduled runs sweep all red accounts. */
  private async targetAccountIds(ctx: AgentContext): Promise<string[]> {
    if (ctx.trigger === "event") {
      const fromParams = [
        ...(typeof ctx.params.accountId === "string" ? [ctx.params.accountId] : []),
        ...(Array.isArray(ctx.params.accountIds) ? ctx.params.accountIds.filter((id): id is string => typeof id === "string") : []),
      ];
      if (fromParams.length > 0) return [...new Set(fromParams)];
    }
    const scores = await ctx.services.scoring.allLatestScores();
    return scores.filter((s) => s.score > RISK_THRESHOLDS.amberMax).map((s) => s.accountId);
  }

  private async detect(ctx: AgentContext, accountId: string, signals: Signal[]): Promise<Detection[]> {
    const detections: Detection[] = [];
    const byType = new Map(signals.map((s) => [s.type, s]));

    const previousOf = async (type: string): Promise<number | null> => {
      const history = await ctx.services.signals.historyForAccount(accountId, type, 2);
      const sorted = [...history].sort((a, b) => b.observedAt.localeCompare(a.observedAt));
      return sorted.length > 1 ? sorted[1].value : null;
    };

    const champion = byType.get("champion_change");
    if (champion && champion.value === 1) {
      detections.push({
        reason: "Champion departure detected",
        severity: "critical",
        context: { signalType: "champion_change", value: champion.value, observedAt: champion.observedAt },
      });
    }

    const tickets = byType.get("open_ticket_count");
    if (tickets && tickets.metadata?.priority === "P1") {
      const previous = await previousOf("open_ticket_count");
      const spiked = previous === null ? tickets.value > 0 : tickets.value > previous;
      if (spiked) {
        detections.push({
          reason: "P1 support ticket spike",
          severity: "critical",
          context: {
            signalType: "open_ticket_count",
            value: tickets.value,
            previousValue: previous,
            delta: previous === null ? null : tickets.value - previous,
            priority: "P1",
          },
        });
      }
    }

    const sessions = byType.get("sessions_30d");
    if (sessions) {
      const previous = await previousOf("sessions_30d");
      if (previous !== null && previous > 0) {
        const dropPct = (previous - sessions.value) / previous;
        if (dropPct > 0.6) {
          detections.push({
            reason: "Usage collapse: sessions dropped more than 60%",
            severity: "high",
            context: {
              signalType: "sessions_30d",
              value: sessions.value,
              previousValue: previous,
              dropPct: Math.round(dropPct * 100),
            },
          });
        }
      }
    }

    const nps = byType.get("nps");
    if (nps) {
      const previous = await previousOf("nps");
      if (previous !== null && previous - nps.value >= 20) {
        detections.push({
          reason: "NPS declined 20 or more points",
          severity: "high",
          context: { signalType: "nps", value: nps.value, previousValue: previous, delta: nps.value - previous },
        });
      }
    }

    return detections;
  }

  summarize(result: AgentResult): string {
    return result.summary;
  }

  audit(ctx: AgentContext, result: AgentResult | null, error: string | null): Omit<AuditLog, "id" | "timestamp"> {
    return buildAudit(this.manifest, ctx, result, error);
  }

  async rollback(_ctx: AgentContext, run: AgentRun): Promise<void> {
    await bestEffortRollback(
      this.manifest,
      run,
      "escalation notifications have already reached their recipients and cannot be unsent; suppressing the record would hide a real risk event.",
    );
  }
}
