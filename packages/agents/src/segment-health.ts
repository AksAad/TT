/**
 * SegmentHealthAgent (agent-spec.md: Agent 6)
 *
 * Purpose: portfolio intelligence — segment accounts by industry, geography,
 * plan tier, and contract size, and save SegmentReports.
 * Schedule: Mondays at 08:00.
 *
 * MVP heuristic (documented): no prior segment averages are available through
 * AgentServices yet, so previousAvgRiskScore is null and `deteriorating` is
 * approximated as avgRiskScore > 55 (upper-amber). Replace with a true
 * week-over-week comparison once ReportWriter exposes prior reports.
 */

import { RISK_THRESHOLDS } from "@verakis/core";
import type { Account, AgentContext, AgentPlugin, AgentResult, AgentRun, AuditLog, SegmentReport } from "@verakis/core";
import type { AgentConfig } from "./config";
import { agentManifest, bestEffortRollback, buildAudit, publishAgentCompleted, requireServices } from "./support";

const DETERIORATING_AVG_THRESHOLD = 55;

const DIMENSIONS: Array<{ dimension: SegmentReport["dimension"]; key: (a: Account) => string | null }> = [
  { dimension: "industry", key: (a) => a.industry },
  { dimension: "geography", key: (a) => a.geography },
  { dimension: "plan_tier", key: (a) => a.planTier },
  { dimension: "contract_size", key: (a) => a.contractSizeBand },
];

export class SegmentHealthAgent implements AgentPlugin {
  readonly manifest = agentManifest("segment-health", "Segment Health Agent", ["segment-report"]);
  readonly schedule = "0 8 * * 1";
  readonly subscribesTo: string[] = [];

  constructor(private readonly _config: AgentConfig) {}

  async validate(ctx: AgentContext): Promise<{ valid: boolean; errors: string[] }> {
    const errors = requireServices(ctx, ["accounts", "scoring", "reports"]);
    return { valid: errors.length === 0, errors };
  }

  async execute(ctx: AgentContext): Promise<AgentResult> {
    const accounts = await ctx.services.accounts.list();
    const scores = await ctx.services.scoring.allLatestScores();
    const scoreByAccount = new Map(scores.map((s) => [s.accountId, s.score]));

    const reports: Omit<SegmentReport, "id" | "generatedAt">[] = [];

    for (const { dimension, key } of DIMENSIONS) {
      const groups = new Map<string, Account[]>();
      for (const account of accounts) {
        const value = key(account);
        if (value === null || value.trim() === "") continue; // Unsegmented accounts are excluded from this dimension.
        const list = groups.get(value) ?? [];
        list.push(account);
        groups.set(value, list);
      }

      for (const [segmentValue, members] of groups) {
        const memberScores = members.map((a) => scoreByAccount.get(a.id)).filter((s): s is number => typeof s === "number");
        const avgRiskScore =
          memberScores.length > 0 ? Math.round((memberScores.reduce((sum, s) => sum + s, 0) / memberScores.length) * 100) / 100 : 0;
        const mrrAtRisk = members
          .filter((a) => (scoreByAccount.get(a.id) ?? 0) > RISK_THRESHOLDS.amberMax)
          .reduce((sum, a) => sum + a.mrr, 0);

        reports.push({
          dimension,
          segmentValue,
          accountCount: members.length,
          avgRiskScore,
          previousAvgRiskScore: null, // No historical segment averages available yet (see header note).
          mrrAtRisk,
          deteriorating: avgRiskScore > DETERIORATING_AVG_THRESHOLD, // MVP heuristic, documented above.
          details: {
            scoredAccounts: memberScores.length,
            unscoredAccounts: members.length - memberScores.length,
            redAccountIds: members.filter((a) => (scoreByAccount.get(a.id) ?? 0) > RISK_THRESHOLDS.amberMax).map((a) => a.id),
          },
        });
      }
    }

    const saved = await ctx.services.reports.saveSegmentReports(reports);

    const result: AgentResult = {
      summary: `Segment health computed: ${saved.length} segments across 4 dimensions covering ${accounts.length} accounts.`,
      outputs: {
        reportCount: saved.length,
        segments: saved.map((r) => ({ dimension: r.dimension, segmentValue: r.segmentValue, avgRiskScore: r.avgRiskScore, mrrAtRisk: r.mrrAtRisk })),
      },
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
      "segment reports are immutable analytical snapshots; superseding them with a new run is the correct correction path.",
    );
  }
}
