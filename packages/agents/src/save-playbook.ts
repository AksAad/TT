/**
 * SavePlaybookAgent (agent-spec.md: Agent 5)
 *
 * Purpose: coordinate churn recovery when an account crosses the critical
 * risk threshold — ensure an outreach draft exists (awaiting human approval)
 * and create a critical follow-up CRM task with a 48-hour SLA.
 * Trigger: RiskScoreCalculated events only (schedule: null).
 *
 * Idempotency: config.alreadyHandled(accountId) lets the application layer
 * report that a critical task already exists for this score; the default is
 * () => false. Skipped runs are reported in outputs, never silent.
 */

import type { AgentContext, AgentPlugin, AgentResult, AgentRun, AuditLog } from "@verakis/core";
import { EventTypes } from "@verakis/core";
import type { AgentConfig } from "./config";
import { agentManifest, bestEffortRollback, buildAudit, publishAgentCompleted, requireServices } from "./support";

const SLA_HOURS = 48;

export class SavePlaybookAgent implements AgentPlugin {
  readonly manifest = agentManifest("save-playbook", "Save Playbook Agent", ["churn-recovery", "task-draft"]);
  readonly schedule: string | null = null;
  readonly subscribesTo = [EventTypes.RiskScoreCalculated];

  constructor(private readonly config: AgentConfig) {}

  async validate(ctx: AgentContext): Promise<{ valid: boolean; errors: string[] }> {
    const errors = requireServices(ctx, ["accounts", "scoring", "outreach", "counterfactuals", "tasks"]);
    if (typeof ctx.params.accountId !== "string" || ctx.params.accountId === "") {
      errors.push("params.accountId (string) is required - this agent runs per RiskScoreCalculated event");
    }
    return { valid: errors.length === 0, errors };
  }

  async execute(ctx: AgentContext): Promise<AgentResult> {
    const accountId = String(ctx.params.accountId);
    const score =
      typeof ctx.params.score === "number"
        ? { score: ctx.params.score, id: typeof ctx.params.riskScoreId === "string" ? ctx.params.riskScoreId : null }
        : await this.latestScoreRef(ctx, accountId);

    if (score.score < this.config.criticalRiskThreshold) {
      const result: AgentResult = {
        summary: `No save playbook needed: account ${accountId} scored ${score.score}, below the critical threshold of ${this.config.criticalRiskThreshold}.`,
        outputs: { accountId, score: score.score, skipped: true, skipReason: "below_critical_threshold" },
        itemsProcessed: 0,
      };
      await publishAgentCompleted(ctx, this.manifest.id, result);
      return result;
    }

    const alreadyHandled = this.config.alreadyHandled ?? (async () => false);
    if (await alreadyHandled(accountId)) {
      const result: AgentResult = {
        summary: `Save playbook skipped for account ${accountId}: a critical follow-up task already exists for this score.`,
        outputs: { accountId, score: score.score, skipped: true, skipReason: "already_handled" },
        itemsProcessed: 0,
      };
      await publishAgentCompleted(ctx, this.manifest.id, result);
      return result;
    }

    const riskScoreId = score.id ?? (await this.latestScoreRef(ctx, accountId)).id;
    if (!riskScoreId) {
      throw new Error(`No risk score found for account ${accountId}; cannot run save playbook.`);
    }

    // Ensure an outreach draft exists for this score (draft only - human approval required before sending).
    let draft = await ctx.services.outreach.latest(accountId);
    if (!draft || draft.riskScoreId !== riskScoreId) {
      draft = await ctx.services.outreach.generateDraft(accountId, riskScoreId);
    }

    // Intervention path from the counterfactual, embedded in the task description.
    let counterfactual = await ctx.services.counterfactuals.latest(accountId);
    if (!counterfactual || counterfactual.riskScoreId !== riskScoreId) {
      counterfactual = await ctx.services.counterfactuals.generate(accountId, riskScoreId);
    }

    const account = await ctx.services.accounts.get(accountId);
    const dueDate = new Date(ctx.now().getTime() + SLA_HOURS * 60 * 60 * 1000).toISOString();

    const task = await ctx.services.tasks.create({
      accountId,
      outreachId: draft.id,
      title: `Save playbook: intervene on ${account?.name ?? accountId} (risk ${score.score})`,
      description:
        `Account crossed the critical risk threshold (score ${score.score} >= ${this.config.criticalRiskThreshold}). ` +
        `Recommended intervention: move ${counterfactual.signalType} from "${counterfactual.currentState}" (${counterfactual.currentValue}) ` +
        `to "${counterfactual.targetState}" (${counterfactual.targetValue}). ${counterfactual.expectedImpact} ` +
        `Projected score after intervention: ${counterfactual.projectedScore}. ` +
        `Review and approve the prepared outreach draft (${draft.id}) within the ${SLA_HOURS}-hour SLA.`,
      priority: "critical",
      dueDate,
      suggestedOwner: account?.ownerUserId ?? null,
    });

    const result: AgentResult = {
      summary: `Save playbook activated for account ${accountId}: outreach draft ready for review and critical task due ${dueDate}.`,
      outputs: {
        accountId,
        score: score.score,
        riskScoreId,
        outreachDraftId: draft.id,
        counterfactualId: counterfactual.id,
        taskId: task.id,
        slaDueDate: dueDate,
        skipped: false,
      },
      itemsProcessed: 1,
    };

    await publishAgentCompleted(ctx, this.manifest.id, result);
    return result;
  }

  private async latestScoreRef(ctx: AgentContext, accountId: string): Promise<{ score: number; id: string | null }> {
    const latest = await ctx.services.scoring.latestScore(accountId);
    if (!latest) throw new Error(`No risk score found for account ${accountId}; cannot run save playbook.`);
    return { score: latest.score, id: latest.id };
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
      "the created task and outreach draft are pending human review and take no effect until approved; cancel them through the review queue so the decision itself is audited.",
    );
  }
}
