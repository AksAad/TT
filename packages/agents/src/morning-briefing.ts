/**
 * MorningBriefingAgent (agent-spec.md: Agent 1)
 *
 * Purpose: generate daily CS priorities — ranked at-risk accounts with
 * narratives, counterfactuals, and outreach drafts ready for human review.
 * Schedule: daily at 06:00.
 * Outputs: rankedAccountIds, draftsCreated, narrativesCreated.
 */

import { RISK_THRESHOLDS } from "@verakis/core";
import type { AgentContext, AgentPlugin, AgentResult, AgentRun, AuditLog } from "@verakis/core";
import type { AgentConfig } from "./config";
import { agentManifest, bestEffortRollback, buildAudit, publishAgentCompleted, requireServices } from "./support";

export class MorningBriefingAgent implements AgentPlugin {
  // Plugin id stays "morning-briefing" so existing audit/run history references resolve;
  // display label is "Executive Briefing Agent" to align with the Dashboard rename.
  readonly manifest = agentManifest("morning-briefing", "Executive Briefing Agent", ["briefing", "outreach-draft"]);
  readonly schedule = "0 6 * * *";
  readonly subscribesTo: string[] = [];

  constructor(private readonly config: AgentConfig) {}

  async validate(ctx: AgentContext): Promise<{ valid: boolean; errors: string[] }> {
    const errors = requireServices(ctx, ["scoring", "narratives", "counterfactuals", "outreach"]);
    if (!(this.config.briefingAccountLimit > 0)) errors.push("config.briefingAccountLimit must be positive");
    return { valid: errors.length === 0, errors };
  }

  async execute(ctx: AgentContext): Promise<AgentResult> {
    const scores = await ctx.services.scoring.allLatestScores();
    const ranked = scores
      .filter((s) => s.score > RISK_THRESHOLDS.greenMax) // amber and red only (>= 40)
      .sort((a, b) => b.score - a.score)
      .slice(0, this.config.briefingAccountLimit);

    let narrativesCreated = 0;
    let draftsCreated = 0;
    const errors: string[] = [];

    for (const score of ranked) {
      // Per-account failures are collected, never silent, and never block the rest of the briefing.
      try {
        const existingNarrative = await ctx.services.narratives.latest(score.accountId);
        if (!existingNarrative || existingNarrative.riskScoreId !== score.id) {
          await ctx.services.narratives.generate(score.accountId, score.id);
          narrativesCreated += 1;
        }

        const existingCf = await ctx.services.counterfactuals.latest(score.accountId);
        if (!existingCf || existingCf.riskScoreId !== score.id) {
          await ctx.services.counterfactuals.generate(score.accountId, score.id);
        }

        if (score.score >= this.config.outreachRiskThreshold) {
          const existingDraft = await ctx.services.outreach.latest(score.accountId);
          if (!existingDraft || existingDraft.riskScoreId !== score.id) {
            await ctx.services.outreach.generateDraft(score.accountId, score.id);
            draftsCreated += 1;
          }
        }
      } catch (err) {
        errors.push(`Account ${score.accountId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const result: AgentResult = {
      summary: `Morning briefing prepared for ${ranked.length} at-risk accounts with ${draftsCreated} outreach drafts ready for review.`,
      outputs: {
        rankedAccountIds: ranked.map((s) => s.accountId),
        draftsCreated,
        narrativesCreated,
        errors,
      },
      itemsProcessed: ranked.length,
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
      "narratives, counterfactuals, and outreach drafts are review artifacts that take no effect until a human approves them; deleting them would erase audit context.",
    );
  }
}
