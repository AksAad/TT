import { describe, expect, it } from "vitest";
import { Account, Signal, VerakisError, classifyRisk } from "@verakis/core";
import {
  DEFAULT_CHURN_DEFINITIONS,
  RiskEngine,
  computeCounterfactual,
  detectDrift,
  evaluateChurnDefinition,
  populationStabilityIndex,
} from "./index";

const NOW = new Date("2026-06-11T00:00:00.000Z");
const FRESH = "2026-06-10T00:00:00.000Z"; // 1 day old
const STALE = "2026-02-01T00:00:00.000Z"; // ~130 days old

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: "acct-1",
    externalIds: {},
    name: "Acme Corp",
    industry: "SaaS",
    geography: "NA",
    planTier: "enterprise",
    contractSizeBand: "50k-250k",
    mrr: 12000,
    renewalDate: "2026-09-01",
    ownerUserId: "user-1",
    championName: "Dana Lee",
    nextQbrDate: null,
    createdAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    ...overrides,
  };
}

let signalSeq = 0;
function makeSignal(type: string, value: number, observedAt: string = FRESH): Signal {
  signalSeq += 1;
  return {
    id: `sig-${signalSeq}`,
    accountId: "acct-1",
    type,
    value,
    source: "test",
    observedAt,
    ingestedAt: observedAt,
    metadata: {},
  };
}

function makeEngine(): RiskEngine {
  return new RiskEngine({ churnDefinition: DEFAULT_CHURN_DEFINITIONS[0], now: () => NOW });
}

describe("RiskEngine.calculate", () => {
  it("throws a validation error when there are no signals", () => {
    const engine = makeEngine();
    expect(() => engine.calculate({ account: makeAccount(), signals: [] })).toThrowError(VerakisError);
    try {
      engine.calculate({ account: makeAccount(), signals: [] });
    } catch (err) {
      expect((err as VerakisError).code).toBe("VALIDATION_ERROR");
    }
  });

  it("throws when no signals match the catalog", () => {
    const engine = makeEngine();
    expect(() =>
      engine.calculate({ account: makeAccount(), signals: [makeSignal("nonexistent_signal", 5)] }),
    ).toThrowError(VerakisError);
  });

  it("renormalizes over present signals so missing categories do not deflate the score", () => {
    const engine = makeEngine();
    // Single product signal at maximum risk: score must be 100, not 40.
    const result = engine.calculate({
      account: makeAccount(),
      signals: [makeSignal("feature_adoption_pct", 0)],
    });
    expect(result.score).toBe(100);
    expect(result.category).toBe("red");
  });

  it("scores 0 for a fully healthy single signal", () => {
    const engine = makeEngine();
    const result = engine.calculate({
      account: makeAccount(),
      signals: [makeSignal("feature_adoption_pct", 100)],
    });
    expect(result.score).toBe(0);
    expect(result.category).toBe("green");
  });

  it("handles increases_risk direction (high value = high risk)", () => {
    const engine = makeEngine();
    const high = engine.calculate({ account: makeAccount(), signals: [makeSignal("days_since_last_login", 30)] });
    const low = engine.calculate({ account: makeAccount(), signals: [makeSignal("days_since_last_login", 0)] });
    expect(high.score).toBe(100);
    expect(low.score).toBe(0);
  });

  it("handles decreases_risk direction (low value = high risk)", () => {
    const engine = makeEngine();
    const result = engine.calculate({ account: makeAccount(), signals: [makeSignal("dau_wau_ratio", 0.25)] });
    expect(result.score).toBe(75);
  });

  it("clamps values outside the healthy range", () => {
    const engine = makeEngine();
    const over = engine.calculate({ account: makeAccount(), signals: [makeSignal("sessions_30d", 500)] });
    expect(over.score).toBe(0);
    const under = engine.calculate({ account: makeAccount(), signals: [makeSignal("nps", -250)] });
    expect(under.score).toBe(100);
  });

  it("treats boolean signals as binary risk", () => {
    const engine = makeEngine();
    const changed = engine.calculate({ account: makeAccount(), signals: [makeSignal("champion_change", 1)] });
    const stable = engine.calculate({ account: makeAccount(), signals: [makeSignal("champion_change", 0)] });
    expect(changed.score).toBe(100);
    expect(stable.score).toBe(0);
  });

  it("weights categories 40/30/30 and splits weight equally within a category", () => {
    const engine = makeEngine();
    // product risk 1, support risk 0, relationship risk 0 -> 0.4 of 100 = 40.
    const result = engine.calculate({
      account: makeAccount(),
      signals: [
        makeSignal("feature_adoption_pct", 0), // product, risk 1
        makeSignal("open_ticket_count", 0), // support, risk 0
        makeSignal("days_since_qbr", 0), // relationship, risk 0
      ],
    });
    expect(result.score).toBe(40);
    expect(result.primaryRiskFactor).toBe("Feature Adoption");
  });

  it("uses only the latest signal per type", () => {
    const engine = makeEngine();
    const result = engine.calculate({
      account: makeAccount(),
      signals: [
        makeSignal("feature_adoption_pct", 0, "2026-05-01T00:00:00.000Z"),
        makeSignal("feature_adoption_pct", 100, FRESH),
      ],
    });
    expect(result.score).toBe(0);
  });

  it("produces contributions sorted descending with previous values and category classification", () => {
    const engine = makeEngine();
    const result = engine.calculate({
      account: makeAccount(),
      signals: [makeSignal("feature_adoption_pct", 41), makeSignal("open_ticket_count", 18)],
      previousValues: { feature_adoption_pct: 58 },
    });
    expect(result.contributions).toHaveLength(2);
    expect(result.contributions[0].weightedContribution).toBeGreaterThanOrEqual(
      result.contributions[1].weightedContribution,
    );
    expect(result.primaryRiskFactor).toBe(result.contributions[0].label);
    const adoption = result.contributions.find((c) => c.signalType === "feature_adoption_pct");
    expect(adoption?.previousValue).toBe(58);
    const tickets = result.contributions.find((c) => c.signalType === "open_ticket_count");
    expect(tickets?.previousValue).toBeNull();
    expect(result.category).toBe(classifyRisk(result.score));
    expect(result.churnDefinitionId).toBe("cd-renewal");
    expect(result.modelVersion).toBe("verakis-risk-v1");
  });

  it("contribution score points sum approximately to the score", () => {
    const engine = makeEngine();
    const result = engine.calculate({
      account: makeAccount(),
      signals: [
        makeSignal("feature_adoption_pct", 41),
        makeSignal("open_ticket_count", 18),
        makeSignal("days_since_qbr", 200),
      ],
    });
    const total = result.contributions.reduce((sum, c) => sum + c.weightedContribution, 0);
    expect(Math.abs(total - result.score)).toBeLessThan(1);
  });
});

describe("RiskEngine confidence", () => {
  const allHealthy: [string, number][] = [
    ["dau_wau_ratio", 1],
    ["feature_adoption_pct", 100],
    ["sessions_30d", 200],
    ["days_since_last_login", 0],
    ["open_ticket_count", 0],
    ["avg_resolution_hours", 0],
    ["latest_csat", 5],
    ["champion_change", 0],
    ["days_since_qbr", 0],
    ["nps", 100],
    ["renewal_days", 365],
  ];

  it("reports high confidence for full, fresh, consistent coverage", () => {
    const engine = makeEngine();
    const result = engine.calculate({
      account: makeAccount(),
      signals: allHealthy.map(([type, value]) => makeSignal(type, value)),
    });
    expect(result.confidence).toBeGreaterThanOrEqual(85);
    expect(result.confidenceBand).toBe("high");
  });

  it("reports low confidence for sparse, stale data", () => {
    const engine = makeEngine();
    const result = engine.calculate({
      account: makeAccount(),
      signals: [makeSignal("feature_adoption_pct", 41, STALE)],
    });
    expect(result.confidence).toBeLessThan(60);
    expect(result.confidenceBand).toBe("low");
  });

  it("reports medium confidence for partial fresh coverage", () => {
    const engine = makeEngine();
    const result = engine.calculate({
      account: makeAccount(),
      signals: allHealthy.slice(0, 6).map(([type, value]) => makeSignal(type, value)),
    });
    expect(result.confidence).toBeGreaterThanOrEqual(60);
    expect(result.confidence).toBeLessThan(85);
    expect(result.confidenceBand).toBe("medium");
  });

  it("lowers confidence when signals disagree", () => {
    const engine = makeEngine();
    const agreeing = engine.calculate({
      account: makeAccount(),
      signals: [makeSignal("feature_adoption_pct", 0), makeSignal("days_since_last_login", 30)],
    });
    const disagreeing = engine.calculate({
      account: makeAccount(),
      signals: [makeSignal("feature_adoption_pct", 0), makeSignal("days_since_last_login", 0)],
    });
    expect(disagreeing.confidence).toBeLessThan(agreeing.confidence);
  });
});

describe("computeCounterfactual", () => {
  it("reduces the projected score and references real values", () => {
    const engine = makeEngine();
    const input = {
      account: makeAccount(),
      signals: [
        makeSignal("feature_adoption_pct", 41),
        makeSignal("open_ticket_count", 18),
        makeSignal("renewal_days", 20),
      ],
    };
    const baseline = engine.calculate(input);
    const cf = computeCounterfactual(engine, input);

    expect(cf.projectedScore).toBeLessThan(baseline.score);
    expect(cf.signalType).not.toBe("renewal_days");
    expect(cf.expectedImpact).toContain(`${cf.currentValue}`);
    expect(cf.expectedImpact).toContain(`${cf.targetValue}`);
    expect(cf.expectedImpact).toContain(`${baseline.score}`);
    expect(cf.expectedImpact).toContain(`${cf.projectedScore}`);
    expect(cf.currentState).toContain(`${cf.currentValue}`);
    expect(cf.targetState).toContain(`${cf.targetValue}`);
  });

  it("excludes renewal_days even when it is the top contributor", () => {
    const engine = makeEngine();
    const input = {
      account: makeAccount(),
      signals: [makeSignal("renewal_days", 5), makeSignal("feature_adoption_pct", 90)],
    };
    const cf = computeCounterfactual(engine, input);
    expect(cf.signalType).toBe("feature_adoption_pct");
  });

  it("treats a departed champion (value 1) as actionable with target 0", () => {
    const engine = makeEngine();
    const input = {
      account: makeAccount(),
      signals: [makeSignal("champion_change", 1), makeSignal("feature_adoption_pct", 95)],
    };
    const cf = computeCounterfactual(engine, input);
    expect(cf.signalType).toBe("champion_change");
    expect(cf.targetValue).toBe(0);
    expect(cf.projectedScore).toBeLessThan(engine.calculate(input).score);
  });

  it("throws when no actionable signal exists", () => {
    const engine = makeEngine();
    const input = {
      account: makeAccount(),
      signals: [makeSignal("renewal_days", 10), makeSignal("champion_change", 0)],
    };
    expect(() => computeCounterfactual(engine, input)).toThrowError(VerakisError);
  });

  it("moves halfway toward the healthy end of the range", () => {
    const engine = makeEngine();
    const input = { account: makeAccount(), signals: [makeSignal("feature_adoption_pct", 41)] };
    const cf = computeCounterfactual(engine, input);
    // Midpoint between 41 and healthyMax 100, rounded.
    expect(cf.targetValue).toBe(71);
    expect(cf.currentState).toBe("Feature Adoption at 41%");
    expect(cf.targetState).toBe("Feature Adoption at 71%");
  });
});

describe("detectDrift", () => {
  const stableScores = [10, 25, 35, 45, 55, 65, 75, 85, 20, 50];

  it("reports no/low severity for identical periods", () => {
    const drift = detectDrift({
      currentScores: stableScores,
      previousScores: [...stableScores],
      currentImportance: { feature_adoption_pct: 0.4 },
      previousImportance: { feature_adoption_pct: 0.4 },
    });
    expect(drift.scoreDistributionShift).toBeLessThan(0.1);
    expect(["none", "low"]).toContain(drift.severity);
  });

  it("detects a large distribution shift via PSI", () => {
    const previous = Array.from({ length: 50 }, (_, i) => 10 + (i % 3) * 10); // concentrated low
    const current = Array.from({ length: 50 }, (_, i) => 70 + (i % 3) * 10); // concentrated high
    const drift = detectDrift({
      currentScores: current,
      previousScores: previous,
      currentImportance: {},
      previousImportance: {},
    });
    expect(drift.scoreDistributionShift).toBeGreaterThan(0.25);
    expect(drift.severity).toBe("high");
    expect(drift.predictionBehaviorChange).toContain("rose");
  });

  it("computes feature importance deltas and references the biggest mover in the summary", () => {
    const drift = detectDrift({
      currentScores: stableScores,
      previousScores: stableScores,
      currentImportance: { feature_adoption_pct: 0.25, open_ticket_count: 0.3 },
      previousImportance: { feature_adoption_pct: 0.4, open_ticket_count: 0.28 },
    });
    expect(drift.featureImportanceShift.feature_adoption_pct).toBeCloseTo(-0.15, 5);
    expect(drift.featureImportanceShift.open_ticket_count).toBeCloseTo(0.02, 5);
    expect(drift.summary).toContain("Feature Adoption");
    expect(drift.summary).toContain("0.15");
    expect(drift.severity).toBe("moderate");
  });

  it("computes per-cohort mean drift", () => {
    const drift = detectDrift({
      currentScores: stableScores,
      previousScores: stableScores,
      currentImportance: {},
      previousImportance: {},
      cohorts: { enterprise: { current: [60, 70], previous: [40, 50] }, smb: { current: [30], previous: [30] } },
    });
    expect(drift.cohortDrift.enterprise).toBe(20);
    expect(drift.cohortDrift.smb).toBe(0);
    expect(drift.summary).toContain("enterprise");
  });

  it("PSI is zero-ish for identical distributions and handles empty input", () => {
    expect(populationStabilityIndex(stableScores, stableScores)).toBeCloseTo(0, 6);
    expect(populationStabilityIndex([], [])).toBe(0);
  });
});

describe("evaluateChurnDefinition", () => {
  const byId = Object.fromEntries(DEFAULT_CHURN_DEFINITIONS.map((d) => [d.id, d]));

  it("ships four definitions with the first active", () => {
    expect(DEFAULT_CHURN_DEFINITIONS.map((d) => d.id)).toEqual(["cd-renewal", "cd-cancel", "cd-mrr50", "cd-inactive90"]);
    expect(DEFAULT_CHURN_DEFINITIONS[0].active).toBe(true);
    expect(DEFAULT_CHURN_DEFINITIONS.slice(1).every((d) => !d.active)).toBe(true);
  });

  it("evaluates renewal_not_executed", () => {
    expect(evaluateChurnDefinition(byId["cd-renewal"], { renewalExecuted: false })).toBe(true);
    expect(evaluateChurnDefinition(byId["cd-renewal"], { renewalExecuted: true })).toBe(false);
    expect(evaluateChurnDefinition(byId["cd-renewal"], {})).toBe(false);
  });

  it("evaluates subscription_canceled", () => {
    expect(evaluateChurnDefinition(byId["cd-cancel"], { subscriptionCanceled: true })).toBe(true);
    expect(evaluateChurnDefinition(byId["cd-cancel"], { subscriptionCanceled: false })).toBe(false);
    expect(evaluateChurnDefinition(byId["cd-cancel"], {})).toBe(false);
  });

  it("evaluates mrr_reduction_50 at the boundary", () => {
    expect(evaluateChurnDefinition(byId["cd-mrr50"], { mrrChangePct: -50 })).toBe(true);
    expect(evaluateChurnDefinition(byId["cd-mrr50"], { mrrChangePct: -75 })).toBe(true);
    expect(evaluateChurnDefinition(byId["cd-mrr50"], { mrrChangePct: -49.9 })).toBe(false);
    expect(evaluateChurnDefinition(byId["cd-mrr50"], {})).toBe(false);
  });

  it("evaluates inactive_90d at the boundary", () => {
    expect(evaluateChurnDefinition(byId["cd-inactive90"], { daysSinceLastLogin: 90 })).toBe(true);
    expect(evaluateChurnDefinition(byId["cd-inactive90"], { daysSinceLastLogin: 89 })).toBe(false);
    expect(evaluateChurnDefinition(byId["cd-inactive90"], {})).toBe(false);
  });

  it("rejects unknown rules", () => {
    expect(() =>
      evaluateChurnDefinition({ id: "x", name: "x", description: "", rule: "mystery", active: false }, {}),
    ).toThrowError(VerakisError);
  });
});

describe("risk classification boundaries", () => {
  it("matches the product-wide thresholds", () => {
    expect(classifyRisk(0)).toBe("green");
    expect(classifyRisk(39)).toBe("green");
    expect(classifyRisk(40)).toBe("amber");
    expect(classifyRisk(70)).toBe("amber");
    expect(classifyRisk(71)).toBe("red");
    expect(classifyRisk(100)).toBe("red");
  });
});
