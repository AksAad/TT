/**
 * DriftMonitorAgent (agent-spec.md: Agent 2)
 *
 * Purpose: monitor prediction quality — score distribution drift (PSI),
 * feature importance shift, and cohort drift — and save a weekly DriftReport.
 * Schedule: Mondays at 07:00.
 *
 * Drift math note: PSI and importance-delta helpers are computed inline in
 * this file on purpose. The scoring package owns score CALCULATION; drift
 * monitoring only compares score DISTRIBUTIONS already exposed through
 * services.scoring, so depending on @verakis/scoring would invert the
 * dependency direction for no benefit.
 */

import { classifyRisk } from "@verakis/core";
import type { AgentContext, AgentPlugin, AgentResult, AgentRun, AuditLog, RiskScore } from "@verakis/core";
import type { AgentConfig } from "./config";
import { agentManifest, bestEffortRollback, buildAudit, publishAgentCompleted, requireServices } from "./support";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const PSI_BINS = 10;
const EPSILON = 1e-4;

/**
 * Population Stability Index over 10 equal-width score bins (0..100).
 * PSI = sum((cur% - prev%) * ln(cur% / prev%)), with epsilon smoothing so
 * empty bins never divide by zero.
 */
export function populationStabilityIndex(current: number[], previous: number[]): number {
  if (current.length === 0 || previous.length === 0) return 0;
  const binShare = (values: number[]): number[] => {
    const counts = new Array(PSI_BINS).fill(0);
    for (const v of values) {
      const bin = Math.min(PSI_BINS - 1, Math.max(0, Math.floor(v / (100 / PSI_BINS))));
      counts[bin] += 1;
    }
    return counts.map((c) => Math.max(c / values.length, EPSILON));
  };
  const cur = binShare(current);
  const prev = binShare(previous);
  let psi = 0;
  for (let i = 0; i < PSI_BINS; i++) {
    psi += (cur[i] - prev[i]) * Math.log(cur[i] / prev[i]);
  }
  return Math.round(psi * 10000) / 10000;
}

/** Severity classification per spec thresholds: <0.1 none/low, 0.1-0.25 moderate, >0.25 high. */
export function classifyPsiSeverity(psi: number): "none" | "low" | "moderate" | "high" {
  if (psi > 0.25) return "high";
  if (psi >= 0.1) return "moderate";
  if (psi >= 0.02) return "low";
  return "none";
}

/** Average absolute weighted contribution per signal type across a score set. */
function aggregateImportance(scores: RiskScore[]): Record<string, number> {
  const totals = new Map<string, { sum: number; count: number }>();
  for (const score of scores) {
    for (const c of score.contributions) {
      const entry = totals.get(c.signalType) ?? { sum: 0, count: 0 };
      entry.sum += Math.abs(c.weightedContribution);
      entry.count += 1;
      totals.set(c.signalType, entry);
    }
  }
  const out: Record<string, number> = {};
  for (const [type, { sum, count }] of totals) out[type] = sum / count;
  return out;
}

function categoryShares(scores: number[]): Record<string, number> {
  const shares: Record<string, number> = { green: 0, amber: 0, red: 0 };
  if (scores.length === 0) return shares;
  for (const s of scores) shares[classifyRisk(s)] += 1;
  for (const key of Object.keys(shares)) shares[key] = shares[key] / scores.length;
  return shares;
}

export class DriftMonitorAgent implements AgentPlugin {
  readonly manifest = agentManifest("drift-monitor", "Drift Monitor Agent", ["drift-report"]);
  readonly schedule = "0 7 * * 1";
  readonly subscribesTo: string[] = [];

  constructor(private readonly _config: AgentConfig) {}

  async validate(ctx: AgentContext): Promise<{ valid: boolean; errors: string[] }> {
    const errors = requireServices(ctx, ["scoring", "reports"]);
    return { valid: errors.length === 0, errors };
  }

  async execute(ctx: AgentContext): Promise<AgentResult> {
    const now = ctx.now();
    const weekAgo = new Date(now.getTime() - WEEK_MS);
    const latest = await ctx.services.scoring.allLatestScores();

    const currentScores: RiskScore[] = [];
    const previousScores: RiskScore[] = [];

    for (const score of latest) {
      const history = await ctx.services.scoring.scoreHistory(score.accountId, 20);
      const sorted = [...history].sort((a, b) => b.calculatedAt.localeCompare(a.calculatedAt));
      const current = sorted[0] ?? score;
      currentScores.push(current);
      // Previous week = most recent score calculated at least 7 days ago.
      const previous = sorted.find((s) => new Date(s.calculatedAt).getTime() <= weekAgo.getTime());
      if (previous) previousScores.push(previous);
    }

    const psi = populationStabilityIndex(
      currentScores.map((s) => s.score),
      previousScores.map((s) => s.score),
    );
    const severity = classifyPsiSeverity(psi);

    const currentImportance = aggregateImportance(currentScores);
    const previousImportance = aggregateImportance(previousScores);
    const featureImportanceShift: Record<string, number> = {};
    for (const type of new Set([...Object.keys(currentImportance), ...Object.keys(previousImportance)])) {
      featureImportanceShift[type] = Math.round(((currentImportance[type] ?? 0) - (previousImportance[type] ?? 0)) * 100) / 100;
    }

    const curShares = categoryShares(currentScores.map((s) => s.score));
    const prevShares = categoryShares(previousScores.map((s) => s.score));
    const cohortDrift: Record<string, number> = {};
    for (const category of ["green", "amber", "red"]) {
      cohortDrift[category] = Math.round((curShares[category] - prevShares[category]) * 10000) / 10000;
    }

    const summary =
      previousScores.length === 0
        ? "Insufficient history: no scores older than one week were available, so drift could not be compared."
        : `Score distribution PSI is ${psi} (${severity} drift) across ${currentScores.length} accounts week over week.`;

    const report = await ctx.services.reports.saveDriftReport({
      periodStart: weekAgo.toISOString(),
      periodEnd: now.toISOString(),
      featureImportanceShift,
      scoreDistributionShift: psi,
      cohortDrift,
      predictionBehaviorChange:
        severity === "none"
          ? "Prediction behavior appears stable; no material distribution change detected."
          : `Prediction distribution shifted (${severity}); review feature importance deltas before trusting week-over-week comparisons.`,
      severity,
      summary,
    });

    const result: AgentResult = {
      summary,
      outputs: { driftReportId: report.id, psi, severity, featureImportanceShift, cohortDrift, accountsCompared: previousScores.length },
      itemsProcessed: currentScores.length,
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
      "drift reports are immutable analytical records; removing one would falsify the monitoring history.",
    );
  }
}
