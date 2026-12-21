/**
 * Briefing generator — deterministic fallback shape tests.
 *
 * The deterministic branch must produce a multi-section, fact-grounded brief
 * with a time-aware greeting + weekday + date + recommendations + cost of
 * inaction. These tests assert the shape so a regression in the operator
 * voice (or worse, a regression to a generic mail-merge string) is caught
 * before it ships.
 */
import { describe, expect, it } from "vitest";
import { DeterministicProvider } from "./deterministic-provider";
import { BriefingGenerator, detectHolidays, describeDate } from "./briefing-generator";

describe("BriefingGenerator deterministic fallback", () => {
  it("produces a multi-section briefing with date, time of day, and a recommendation", async () => {
    const gen = new BriefingGenerator(new DeterministicProvider(), null);
    const wednesday = new Date("2026-06-17T08:30:00Z"); // Wednesday morning UTC; local may differ
    const res = await gen.generate({
      userName: "Akshat Sharma",
      timeOfDay: "morning",
      atRiskCount: 4,
      mrrAtRisk: 82_500,
      pendingOutreach: 2,
      pendingCalls: 1,
      pendingEscalations: 0,
      topAccounts: [
        {
          name: "Acme Robotics",
          score: 63,
          primaryRiskFactor: "feature_adoption_pct",
          mrr: 18_000,
          renewalDate: "2026-07-19",
          daysToRenewal: 35,
        },
        {
          name: "Globex",
          score: 75,
          primaryRiskFactor: "open_ticket_count",
          mrr: 22_500,
          renewalDate: "2026-08-02",
          daysToRenewal: 49,
        },
      ],
      now: wednesday.toISOString(),
    });

    expect(res.source).toBe("deterministic");

    // Time-of-day greeting
    expect(res.text).toMatch(/Good morning, Akshat\b/);

    // Date metadata returned to caller
    expect(res.timeOfDay).toBe("morning");
    expect(res.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(typeof res.dayOfWeek).toBe("string");
    expect(res.dayOfWeek.length).toBeGreaterThan(0);

    // "It's <weekday>, <Month Day>." appears in the greeting line
    expect(res.text).toMatch(/it's \w+, \w+ \d{1,2}/i);

    // State of the world section names the counts
    expect(res.text).toMatch(/^\$82\.5K in recurring revenue is exposed/);
    expect(res.text).toMatch(/across 4 accounts/);
    expect(res.text).toMatch(/\$82\.5K/);

    // Already prepared section names the pending counts
    expect(res.text).toMatch(/Already prepared/);
    expect(res.text).toMatch(/2 drafts/);
    expect(res.text).toMatch(/1 call/);

    // Recommendations section lists Acme + Globex with reasons and actions
    expect(res.text).toMatch(/What to act on next/);
    expect(res.text).toMatch(/Acme Robotics/);
    expect(res.text).toMatch(/Globex/);
    expect(res.text).toMatch(/Recommended:/);

    // Cost of inaction section
    expect(res.text).toMatch(/Cost of inaction/);
    expect(res.text).toMatch(/\$82\.5K MRR/);
  });

  it("handles an empty portfolio without producing an empty briefing", async () => {
    const gen = new BriefingGenerator(new DeterministicProvider(), null);
    const res = await gen.generate({
      userName: null,
      timeOfDay: "afternoon",
      atRiskCount: 0,
      mrrAtRisk: 0,
      pendingOutreach: 0,
      pendingCalls: 0,
      pendingEscalations: 0,
      topAccounts: [],
      now: "2026-06-17T15:00:00Z",
    });
    expect(res.source).toBe("deterministic");
    expect(res.text).toMatch(/Good afternoon, there/);
    expect(res.text).toMatch(/No accounts are flagged in the available data/);
    expect(res.text).not.toContain("portfolio is secure");
  });
});

describe("detectHolidays", () => {
  it("detects Independence Day on July 4", () => {
    expect(detectHolidays(new Date(2026, 6, 4))).toContain("Independence Day");
  });
  it("detects Christmas on December 25", () => {
    expect(detectHolidays(new Date(2026, 11, 25))).toContain("Christmas Day");
  });
  it("detects start of quarter on April 1", () => {
    expect(detectHolidays(new Date(2026, 3, 1))).toContain("start of quarter");
  });
  it("detects end of quarter on March 31", () => {
    expect(detectHolidays(new Date(2026, 2, 31))).toContain("end of quarter");
  });
  it("detects end of fiscal year on December 31", () => {
    expect(detectHolidays(new Date(2026, 11, 31))).toContain("end of fiscal year");
  });
  it("returns empty array on an unremarkable day", () => {
    expect(detectHolidays(new Date(2026, 5, 17))).toEqual([]);
  });
});

describe("describeDate", () => {
  it("formats weekday + monthDay + iso correctly", () => {
    const m = describeDate(new Date(2026, 5, 17), "morning"); // June 17, 2026 (Wed)
    expect(m.dayOfWeek).toBe("Wednesday");
    expect(m.monthDay).toBe("June 17");
    expect(m.iso).toBe("2026-06-17");
    expect(m.year).toBe(2026);
  });
});
