/**
 * HeuristicRecommender — unit tests for the rule matrix.
 * Pure: no DB, no fetch, no time, deterministic.
 */
import { describe, expect, it } from "vitest";
import type { Counterfactual, FollowUpTask, Narrative, OutreachDraft, RiskScore } from "@verakis/core";
import { HeuristicRecommender, type AccountContextSnapshot } from "./recommender";

const NOW = new Date("2026-06-14T10:00:00.000Z");
const THRESHOLDS = { outreachRiskThreshold: 70, criticalRiskThreshold: 80 };

function ctx(overrides: Partial<AccountContextSnapshot> = {}): AccountContextSnapshot {
  return {
    accountId: "acct-1",
    riskScore: null,
    latestNarrative: null,
    latestCounterfactual: null,
    latestOutreach: null,
    openTasks: [],
    lastScheduledCallAt: null,
    ...overrides,
  };
}

function risk(score: number, overrides: Partial<RiskScore> = {}): RiskScore {
  return {
    id: "rs-1",
    accountId: "acct-1",
    score,
    category: score >= 80 ? "red" : score >= 70 ? "amber" : "green",
    primaryRiskFactor: "Login frequency dropped 60%",
    contributions: [
      { signalType: "logins_7d", label: "Logins (7d)", rawValue: 2, previousValue: 12, normalizedRisk: 0.8, weight: 30, weightedContribution: 24 },
    ],
    confidence: 85,
    confidenceBand: "high",
    churnDefinitionId: "cd-1",
    modelVersion: "v1",
    calculatedAt: NOW.toISOString(),
    ...overrides,
  };
}

function outreach(status: OutreachDraft["status"], updatedAtMsAgo: number): OutreachDraft {
  return {
    id: "o-1",
    accountId: "acct-1",
    riskScoreId: "rs-1",
    subject: "s",
    body: "b",
    status,
    reasoningInputs: {},
    generatedBy: "test",
    approvedBy: null,
    approvedAt: null,
    createdAt: new Date(NOW.getTime() - updatedAtMsAgo).toISOString(),
    updatedAt: new Date(NOW.getTime() - updatedAtMsAgo).toISOString(),
  };
}

function task(priority: FollowUpTask["priority"]): FollowUpTask {
  return {
    id: "t-1",
    accountId: "acct-1",
    outreachId: null,
    title: "x",
    description: "y",
    priority,
    status: "open",
    dueDate: NOW.toISOString(),
    suggestedOwner: null,
    crmSyncStatus: "not_configured",
    crmExternalId: null,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
  };
}

describe("HeuristicRecommender", () => {
  const r = new HeuristicRecommender();

  it("returns no proposals when score is below outreach threshold", () => {
    const out = r.propose(ctx({ riskScore: risk(50) }), THRESHOLDS, NOW);
    expect(out).toEqual([]);
  });

  it("returns no proposals when riskScore is missing (cannot recommend without context)", () => {
    const out = r.propose(ctx({ riskScore: null }), THRESHOLDS, NOW);
    expect(out).toEqual([]);
  });

  it("critical risk with no outreach/calls/tasks → all three critical-tier proposals", () => {
    const out = r.propose(ctx({ riskScore: risk(85) }), THRESHOLDS, NOW);
    const kinds = out.map((p) => p.kind);
    expect(kinds).toContain("outreach.send_email");
    expect(kinds).toContain("schedule.book_call");
    expect(kinds).toContain("task.escalate");
    // Confidence ordering for the same context is fixed by the rules.
    expect(out.find((p) => p.kind === "outreach.send_email")?.confidence).toBeGreaterThan(
      out.find((p) => p.kind === "schedule.book_call")!.confidence,
    );
  });

  it("suppresses outreach.send_email when an approved outreach happened in the last 24h", () => {
    const out = r.propose(
      ctx({ riskScore: risk(85), latestOutreach: outreach("approved", 3 * 3600 * 1000) }),
      THRESHOLDS,
      NOW,
    );
    expect(out.map((p) => p.kind)).not.toContain("outreach.send_email");
  });

  it("does NOT suppress outreach when the latest draft is still pending review", () => {
    const out = r.propose(
      ctx({ riskScore: risk(85), latestOutreach: outreach("draft", 3 * 3600 * 1000) }),
      THRESHOLDS,
      NOW,
    );
    expect(out.map((p) => p.kind)).toContain("outreach.send_email");
  });

  it("suppresses schedule.book_call when a call is scheduled within the last 7 days", () => {
    const callTime = new Date(NOW.getTime() - 3 * 24 * 3600 * 1000).toISOString();
    const out = r.propose(ctx({ riskScore: risk(85), lastScheduledCallAt: callTime }), THRESHOLDS, NOW);
    expect(out.map((p) => p.kind)).not.toContain("schedule.book_call");
  });

  it("suppresses task.escalate when a critical open task already exists", () => {
    const out = r.propose(ctx({ riskScore: risk(85), openTasks: [task("critical")] }), THRESHOLDS, NOW);
    expect(out.map((p) => p.kind)).not.toContain("task.escalate");
  });

  it("amber-tier risk (≥ outreach, < critical) with no tasks → task.create only", () => {
    const out = r.propose(ctx({ riskScore: risk(75) }), THRESHOLDS, NOW);
    expect(out.map((p) => p.kind)).toEqual(["task.create"]);
  });

  it("amber-tier risk WITH any open task → no proposal (don't pile on)", () => {
    const out = r.propose(ctx({ riskScore: risk(75), openTasks: [task("high")] }), THRESHOLDS, NOW);
    expect(out).toEqual([]);
  });

  it("expected_impact for outreach uses counterfactual delta when available, heuristic otherwise", () => {
    const cf: Counterfactual = {
      id: "cf-1",
      accountId: "acct-1",
      riskScoreId: "rs-1",
      signalType: "logins_7d",
      currentState: "low",
      targetState: "normal",
      currentValue: 2,
      targetValue: 10,
      projectedScore: 60,
      expectedImpact: "from 85 → 60 if logins recover",
      createdAt: NOW.toISOString(),
    };
    const out = r.propose(ctx({ riskScore: risk(85), latestCounterfactual: cf }), THRESHOLDS, NOW);
    const outreachProp = out.find((p) => p.kind === "outreach.send_email")!;
    expect(outreachProp.expectedImpact.basis).toBe("model");
    expect(outreachProp.expectedImpact.estimate).toBe(25); // 85 - 60
  });

  it("rationale references the primary risk factor (auditable explanation)", () => {
    const out = r.propose(
      ctx({ riskScore: risk(85, { primaryRiskFactor: "Support tickets up 4x" }) }),
      THRESHOLDS,
      NOW,
    );
    expect(out[0].rationale).toContain("Support tickets up 4x");
  });
});
