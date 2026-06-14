/**
 * HeuristicRecommender — Phase 2 of ADR-004.
 *
 * Deterministic, rules-driven recommender. No LLM call. The MVP intentionally
 * keeps the ranker explainable so every proposal's rationale can be derived
 * from the same inputs by a human reviewing the audit trail. The LLM-as-ranker
 * path is deferred to Phase 6 (re-ranking with outcome history).
 *
 * Rules (highest-priority first):
 *   1. Critical risk (score ≥ critical threshold) + no approved/sent outreach
 *      in last 24h  → outreach.send_email   (confidence 0.92, basis: heuristic)
 *   2. Critical risk + no scheduled call in the last 7 days
 *                                            → schedule.book_call   (0.85)
 *   3. Critical risk + no open critical task
 *                                            → task.escalate        (0.80)
 *   4. Outreach-tier risk (score ≥ outreach threshold) + no open task
 *                                            → task.create          (0.65)
 *
 * Each rule produces at most one ActionProposal — the Recommender never
 * stacks two proposals of the same kind in one batch.
 */
import type { ActionKind, Counterfactual, FollowUpTask, Narrative, OutreachDraft, RiskScore } from "@verakis/core";
import type { NewProposal } from "../repositories/proposals";

export interface AccountContextSnapshot {
  accountId: string;
  riskScore: RiskScore | null;
  latestNarrative: Narrative | null;
  latestCounterfactual: Counterfactual | null;
  latestOutreach: OutreachDraft | null;
  openTasks: FollowUpTask[];
  /** ISO timestamp of the most recent scheduled call, or null. */
  lastScheduledCallAt: string | null;
}

export interface RecommenderThresholds {
  outreachRiskThreshold: number;
  criticalRiskThreshold: number;
}

const ONE_DAY_MS = 24 * 3600 * 1000;
const SEVEN_DAYS_MS = 7 * ONE_DAY_MS;

export class HeuristicRecommender {
  propose(ctx: AccountContextSnapshot, thresholds: RecommenderThresholds, now: Date = new Date()): NewProposal[] {
    if (!ctx.riskScore) return [];
    const score = ctx.riskScore.score;
    const isCritical = score >= thresholds.criticalRiskThreshold;
    const needsOutreach = score >= thresholds.outreachRiskThreshold;
    if (!needsOutreach) return [];

    const proposals: NewProposal[] = [];
    const primaryFactor = ctx.riskScore.primaryRiskFactor;
    const supporting = ctx.riskScore.contributions
      .slice(0, 3)
      .map((c) => c.signalType);

    // Rule 1: critical + no recent outreach → send_email
    if (isCritical && !hasRecentOutreach(ctx.latestOutreach, now)) {
      proposals.push({
        accountId: ctx.accountId,
        kind: "outreach.send_email",
        rationale:
          `Risk score ${score} is at or above the critical threshold (${thresholds.criticalRiskThreshold}). ` +
          `Primary factor: ${primaryFactor}. No outreach has been sent or approved in the last 24 hours.`,
        supportingSignals: supporting,
        confidence: 0.92,
        expectedImpact: {
          metric: "risk_score_delta",
          estimate: ctx.latestCounterfactual?.projectedScore != null
            ? Math.max(0, score - ctx.latestCounterfactual.projectedScore)
            : 8,
          basis: ctx.latestCounterfactual ? "model" : "heuristic",
        },
        payload: {
          tone: "executive",
          primaryFactor,
          riskScoreId: ctx.riskScore.id,
          narrativeId: ctx.latestNarrative?.id ?? null,
        },
      });
    }

    // Rule 2: critical + no recent call → schedule
    if (isCritical && !hasRecentCall(ctx.lastScheduledCallAt, now)) {
      proposals.push({
        accountId: ctx.accountId,
        kind: "schedule.book_call",
        rationale:
          `Risk score ${score} is critical. No call has been scheduled in the last 7 days; ` +
          `a face-to-face conversation accelerates intervention beyond email.`,
        supportingSignals: supporting,
        confidence: 0.85,
        expectedImpact: { metric: "risk_score_delta", estimate: 5, basis: "heuristic" },
        payload: { durationMinutes: 30, agendaHint: primaryFactor, riskScoreId: ctx.riskScore.id },
      });
    }

    // Rule 3: critical + no open critical task → escalate
    if (isCritical && !ctx.openTasks.some((t) => t.priority === "critical")) {
      proposals.push({
        accountId: ctx.accountId,
        kind: "task.escalate",
        rationale:
          `Risk score ${score} is critical and no open critical task exists. ` +
          `Escalation ensures leadership visibility on the recovery effort.`,
        supportingSignals: supporting,
        confidence: 0.8,
        expectedImpact: { metric: "task_closed", estimate: 1, basis: "heuristic" },
        payload: {
          title: `Critical churn risk: ${primaryFactor}`,
          priority: "critical",
          suggestedOwner: null,
          riskScoreId: ctx.riskScore.id,
        },
      });
    }

    // Rule 4: outreach-tier (not critical) + no open task → create task
    if (!isCritical && needsOutreach && ctx.openTasks.length === 0) {
      proposals.push({
        accountId: ctx.accountId,
        kind: "task.create",
        rationale:
          `Risk score ${score} is at or above the outreach threshold (${thresholds.outreachRiskThreshold}) ` +
          `but below critical. Open a follow-up task to investigate ${primaryFactor}.`,
        supportingSignals: supporting,
        confidence: 0.65,
        expectedImpact: { metric: "task_closed", estimate: 1, basis: "heuristic" },
        payload: {
          title: `Follow up: ${primaryFactor}`,
          priority: "high",
          suggestedOwner: null,
          riskScoreId: ctx.riskScore.id,
        },
      });
    }

    return proposals;
  }
}

function hasRecentOutreach(latest: OutreachDraft | null, now: Date): boolean {
  if (!latest) return false;
  if (latest.status !== "approved" && latest.status !== "sent") return false;
  return now.getTime() - new Date(latest.updatedAt).getTime() < ONE_DAY_MS;
}

function hasRecentCall(lastIso: string | null, now: Date): boolean {
  if (!lastIso) return false;
  return now.getTime() - new Date(lastIso).getTime() < SEVEN_DAYS_MS;
}

export const RECOMMENDER_KINDS: readonly ActionKind[] = [
  "outreach.send_email",
  "schedule.book_call",
  "task.escalate",
  "task.create",
];
