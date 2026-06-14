/**
 * QbrPrepAgent (agent-spec.md: Agent 4)
 *
 * Purpose: prepare QBR packages for accounts with a review within 48 hours.
 * Schedule: every 6 hours.
 * Package contents: usage trends, support history, risk trajectory, ROI
 * indicators, and talking points that reference actual signal values.
 */

import type { AgentContext, AgentPlugin, AgentResult, AgentRun, AuditLog } from "@verakis/core";
import type { AgentConfig } from "./config";
import { agentManifest, bestEffortRollback, buildAudit, publishAgentCompleted, requireServices } from "./support";

const QBR_WINDOW_HOURS = 48;
const PRODUCT_TREND_SIGNALS = ["sessions_30d", "feature_adoption_pct", "dau_wau_ratio"];
const SUPPORT_SIGNALS = ["open_ticket_count", "avg_resolution_hours", "latest_csat"];

export class QbrPrepAgent implements AgentPlugin {
  readonly manifest = agentManifest("qbr-prep", "QBR Prep Agent", ["qbr-package"]);
  readonly schedule = "0 */6 * * *";
  readonly subscribesTo: string[] = [];

  constructor(private readonly _config: AgentConfig) {}

  async validate(ctx: AgentContext): Promise<{ valid: boolean; errors: string[] }> {
    const errors = requireServices(ctx, ["accounts", "signals", "scoring"]);
    return { valid: errors.length === 0, errors };
  }

  async execute(ctx: AgentContext): Promise<AgentResult> {
    const accounts = await ctx.services.accounts.withUpcomingQbr(QBR_WINDOW_HOURS);
    const packages: Record<string, unknown> = {};

    for (const account of accounts) {
      const usageTrends: Record<string, { observedAt: string; value: number }[]> = {};
      for (const type of PRODUCT_TREND_SIGNALS) {
        const history = await ctx.services.signals.historyForAccount(account.id, type, 12);
        usageTrends[type] = history.map((s) => ({ observedAt: s.observedAt, value: s.value }));
      }

      const latestSignals = await ctx.services.signals.latestForAccount(account.id);
      const supportHistory = latestSignals
        .filter((s) => SUPPORT_SIGNALS.includes(s.type))
        .map((s) => ({ type: s.type, value: s.value, observedAt: s.observedAt }));

      const scoreHistory = await ctx.services.scoring.scoreHistory(account.id, 8);
      const riskTrajectory = scoreHistory.map((s) => ({ calculatedAt: s.calculatedAt, score: s.score, category: s.category }));

      const adoption = latestSignals.find((s) => s.type === "feature_adoption_pct");
      const roiIndicators = {
        mrr: account.mrr,
        featureAdoptionPct: adoption?.value ?? null,
        planTier: account.planTier,
      };

      const latestScore = await ctx.services.scoring.latestScore(account.id);
      const talkingPoints: string[] = [];
      if (latestScore) {
        talkingPoints.push(
          `Current risk score is ${latestScore.score} (${latestScore.category}); primary factor: ${latestScore.primaryRiskFactor}.`,
        );
        const topContributors = [...latestScore.contributions]
          .sort((a, b) => b.weightedContribution - a.weightedContribution)
          .slice(0, 3);
        for (const c of topContributors) {
          const trend = c.previousValue !== null ? ` (previously ${c.previousValue})` : "";
          talkingPoints.push(`${c.label} is at ${c.rawValue}${trend}, contributing ${Math.round(c.weightedContribution)} risk points.`);
        }
      }
      if (adoption) {
        talkingPoints.push(`Feature adoption stands at ${adoption.value}% against a plan paying ${account.mrr} MRR — discuss expansion or enablement.`);
      }

      packages[account.id] = {
        accountId: account.id,
        accountName: account.name,
        nextQbrDate: account.nextQbrDate,
        usageTrends,
        supportHistory,
        riskTrajectory,
        roiIndicators,
        talkingPoints,
      };
    }

    const result: AgentResult = {
      summary: `Prepared QBR packages for ${accounts.length} accounts with reviews in the next ${QBR_WINDOW_HOURS} hours.`,
      outputs: { packages, accountIds: accounts.map((a) => a.id) },
      itemsProcessed: accounts.length,
    };

    await publishAgentCompleted(ctx, this.manifest.id, result);
    return result;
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
      "QBR packages are read-only preparation material held in run outputs; nothing external was modified.",
    );
  }
}
