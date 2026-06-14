import { describe, expect, it } from "vitest";
import { computeImpact, sortByImpactDesc } from "./impact-score";

describe("computeImpact", () => {
  it("returns higher impact for high-risk + high-MRR + near-renewal accounts", () => {
    const now = new Date("2026-06-14");
    const a = computeImpact({ riskScore: 90, mrr: 50_000, renewalDate: "2026-07-01", now });
    const b = computeImpact({ riskScore: 30, mrr: 500, renewalDate: "2027-01-01", now });
    expect(a.score).toBeGreaterThan(b.score);
  });

  it("treats overdue renewals as highest priority renewal proximity", () => {
    const now = new Date("2026-06-14");
    const overdue = computeImpact({ riskScore: 50, mrr: 1000, renewalDate: "2026-01-01", now });
    expect(overdue.components.renewalProximityWeight).toBe(1);
  });

  it("falls back to neutral renewal weight when renewalDate is null", () => {
    const r = computeImpact({ riskScore: 50, mrr: 1000, renewalDate: null });
    expect(r.components.renewalProximityWeight).toBe(0.5);
  });

  it("saturates at high MRR (log scale)", () => {
    const a = computeImpact({ riskScore: 50, mrr: 100_000, renewalDate: null });
    const b = computeImpact({ riskScore: 50, mrr: 200_000, renewalDate: null });
    // log curve means doubling MRR past the ceiling barely moves the needle
    expect(b.score - a.score).toBeLessThan(5);
  });

  it("sortByImpactDesc orders by score descending", () => {
    const items = [
      { id: "a", impact: computeImpact({ riskScore: 30, mrr: 100, renewalDate: null }) },
      { id: "b", impact: computeImpact({ riskScore: 90, mrr: 50_000, renewalDate: "2026-07-01", now: new Date("2026-06-14") }) },
      { id: "c", impact: computeImpact({ riskScore: 60, mrr: 5_000, renewalDate: null }) },
    ];
    const sorted = sortByImpactDesc(items).map((i) => i.id);
    expect(sorted[0]).toBe("b");
    expect(sorted[sorted.length - 1]).toBe("a");
  });
});
