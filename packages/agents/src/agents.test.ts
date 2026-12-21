import { describe, expect, it } from "vitest";
import { EventTypes, InMemoryEventBus } from "@verakis/core";
import type { DomainEvent } from "@verakis/core";
import { DEFAULT_AGENT_CONFIG } from "./config";
import type { AgentConfig } from "./config";
import { MorningBriefingAgent } from "./morning-briefing";
import { DriftMonitorAgent, classifyPsiSeverity, populationStabilityIndex } from "./drift-monitor";
import { AnomalyEscalationAgent } from "./anomaly-escalation";
import { QbrPrepAgent } from "./qbr-prep";
import { SavePlaybookAgent } from "./save-playbook";
import { SegmentHealthAgent } from "./segment-health";
import { createBuiltinAgents } from "./index";
import { makeAccount, makeCtx, makeFakeServices, makeScore, makeSignal, NOW } from "./fixtures";

const config: AgentConfig = { ...DEFAULT_AGENT_CONFIG };

function captureEvents(bus: InMemoryEventBus): DomainEvent[] {
  const seen: DomainEvent[] = [];
  bus.subscribeAll((e) => {
    seen.push(e);
  });
  return seen;
}

describe("createBuiltinAgents", () => {
  it("returns all six agents with agent manifests and shared contract", () => {
    const agents = createBuiltinAgents(config);
    expect(agents.map((a) => a.manifest.id)).toEqual([
      "morning-briefing",
      "drift-monitor",
      "anomaly-escalation",
      "qbr-prep",
      "save-playbook",
      "segment-health",
    ]);
    for (const agent of agents) {
      expect(agent.manifest.kind).toBe("agent");
      expect(agent.manifest.version).toBe("1.0.0");
      expect(agent.manifest.author).toBe("Verakis");
    }
  });
});

describe("MorningBriefingAgent", () => {
  it("ranks at-risk accounts descending, respects the limit and outreach threshold", async () => {
    const { services, calls } = makeFakeServices({
      scores: [
        makeScore({ accountId: "low", score: 20 }), // green: excluded
        makeScore({ accountId: "amber", score: 50 }), // included, no draft (< 55)
        makeScore({ accountId: "red", score: 90 }), // included, draft
        makeScore({ accountId: "mid", score: 60 }), // included, draft
      ],
    });
    const agent = new MorningBriefingAgent({ ...config, briefingAccountLimit: 3 });
    const ctx = makeCtx(services);
    const events = captureEvents(ctx.events as InMemoryEventBus);

    const result = await agent.execute(ctx);

    expect(result.outputs.rankedAccountIds).toEqual(["red", "mid", "amber"]);
    expect(result.outputs.draftsCreated).toBe(2);
    expect(result.outputs.narrativesCreated).toBe(3);
    expect(calls.drafts.map((d) => d.accountId).sort()).toEqual(["mid", "red"]);
    expect(calls.counterfactuals).toHaveLength(3);
    expect(events.some((e) => e.type === EventTypes.AgentCompleted)).toBe(true);
  });

  it("enforces the account limit when more accounts qualify", async () => {
    const { services } = makeFakeServices({
      scores: Array.from({ length: 15 }, (_, i) => makeScore({ accountId: `acc-${i}`, score: 41 + i })),
    });
    const agent = new MorningBriefingAgent(config); // limit 10
    const result = await agent.execute(makeCtx(services));
    expect((result.outputs.rankedAccountIds as string[]).length).toBe(10);
    expect((result.outputs.rankedAccountIds as string[])[0]).toBe("acc-14");
  });

  it("fails validation when a required service is missing", async () => {
    const { services } = makeFakeServices();
    const broken = { ...services, narratives: undefined } as unknown as typeof services;
    const agent = new MorningBriefingAgent(config);
    const check = await agent.validate(makeCtx(broken));
    expect(check.valid).toBe(false);
    expect(check.errors).toContain("Required service missing: services.narratives");
  });

  it("produces a fully populated audit record", () => {
    const { services } = makeFakeServices();
    const agent = new MorningBriefingAgent(config);
    const ctx = makeCtx(services);
    const entry = agent.audit(ctx, { summary: "done", outputs: { x: 1 }, itemsProcessed: 2 }, null);
    expect(entry).toMatchObject({
      actorType: "agent",
      actorId: "morning-briefing",
      trigger: "schedule:scheduler",
      approvalDecision: "not_required",
      outcome: "success",
    });
    expect(entry.outputs).toMatchObject({ x: 1, itemsProcessed: 2 });
    const failure = agent.audit(ctx, null, "boom");
    expect(failure.outcome).toBe("failure");
    expect(failure.outputs).toEqual({ error: "boom" });
  });
});

describe("DriftMonitorAgent", () => {
  it("classifies PSI severity per spec thresholds", () => {
    expect(classifyPsiSeverity(0.0)).toBe("none");
    expect(classifyPsiSeverity(0.05)).toBe("low");
    expect(classifyPsiSeverity(0.1)).toBe("moderate");
    expect(classifyPsiSeverity(0.25)).toBe("moderate");
    expect(classifyPsiSeverity(0.26)).toBe("high");
  });

  it("computes zero PSI for identical distributions and positive PSI for shifted ones", () => {
    const stable = [10, 20, 30, 40, 50, 60, 70, 80, 90];
    expect(populationStabilityIndex(stable, stable)).toBe(0);
    const shifted = stable.map((s) => Math.min(99, s + 40));
    expect(populationStabilityIndex(shifted, stable)).toBeGreaterThan(0.25);
  });

  it("saves a drift report comparing current scores against last week", async () => {
    const weekOld = new Date(NOW.getTime() - 8 * 24 * 60 * 60 * 1000).toISOString();
    const current = makeScore({ accountId: "a1", score: 85, calculatedAt: NOW.toISOString() });
    const previous = makeScore({ accountId: "a1", score: 20, calculatedAt: weekOld });
    const { services, calls } = makeFakeServices({
      scores: [current],
      scoreHistories: { a1: [current, previous] },
    });
    const agent = new DriftMonitorAgent(config);
    const result = await agent.execute(makeCtx(services));

    expect(calls.driftReports).toHaveLength(1);
    expect(calls.driftReports[0].scoreDistributionShift).toBeGreaterThan(0);
    expect(result.outputs.accountsCompared).toBe(1);
    expect(["none", "low", "moderate", "high"]).toContain(calls.driftReports[0].severity);
  });
});

describe("AnomalyEscalationAgent", () => {
  const agent = new AnomalyEscalationAgent(config);

  it("escalates champion departure and usage collapse with context, publishing events", async () => {
    const { services, calls } = makeFakeServices({
      accounts: [makeAccount({ id: "a1", name: "Acme" })],
      latestSignals: {
        a1: [
          makeSignal({ accountId: "a1", type: "champion_change", value: 1 }),
          makeSignal({ accountId: "a1", type: "sessions_30d", value: 10 }),
        ],
      },
      signalHistories: {
        a1: {
          sessions_30d: [
            makeSignal({ accountId: "a1", type: "sessions_30d", value: 10, observedAt: NOW.toISOString() }),
            makeSignal({ accountId: "a1", type: "sessions_30d", value: 100, observedAt: "2026-06-01T00:00:00Z" }),
          ],
        },
      },
    });
    const ctx = makeCtx(services, { trigger: "event", triggeredBy: EventTypes.SignalReceived, params: { accountId: "a1" } });
    const events = captureEvents(ctx.events as InMemoryEventBus);

    const result = await agent.execute(ctx);

    expect(calls.escalations).toHaveLength(2);
    const reasons = calls.escalations.map((e) => e.reason);
    expect(reasons.some((r) => r.includes("Champion departure"))).toBe(true);
    expect(reasons.some((r) => r.includes("Usage collapse"))).toBe(true);
    const collapse = calls.escalations.find((e) => e.reason.includes("Usage collapse"));
    expect(collapse?.severity).toBe("high");
    expect(collapse?.context).toMatchObject({ value: 10, previousValue: 100, dropPct: 90 });
    expect(events.filter((e) => e.type === EventTypes.AnomalyEscalated)).toHaveLength(2);
    expect(result.outputs.escalations).toHaveLength(2);
  });

  it("does not escalate healthy accounts", async () => {
    const { services, calls } = makeFakeServices({
      accounts: [makeAccount({ id: "healthy" })],
      latestSignals: {
        healthy: [
          makeSignal({ accountId: "healthy", type: "champion_change", value: 0 }),
          makeSignal({ accountId: "healthy", type: "sessions_30d", value: 95 }),
          makeSignal({ accountId: "healthy", type: "nps", value: 60 }),
        ],
      },
      signalHistories: {
        healthy: {
          sessions_30d: [
            makeSignal({ accountId: "healthy", type: "sessions_30d", value: 95 }),
            makeSignal({ accountId: "healthy", type: "sessions_30d", value: 100, observedAt: "2026-06-01T00:00:00Z" }),
          ],
          nps: [
            makeSignal({ accountId: "healthy", type: "nps", value: 60 }),
            makeSignal({ accountId: "healthy", type: "nps", value: 65, observedAt: "2026-06-01T00:00:00Z" }),
          ],
        },
      },
    });
    const ctx = makeCtx(services, { trigger: "event", triggeredBy: EventTypes.SignalReceived, params: { accountId: "healthy" } });
    await agent.execute(ctx);
    expect(calls.escalations).toHaveLength(0);
  });

  it("sweeps all red accounts on scheduled runs", async () => {
    const { services, calls } = makeFakeServices({
      accounts: [makeAccount({ id: "red" }), makeAccount({ id: "green" })],
      scores: [makeScore({ accountId: "red", score: 90 }), makeScore({ accountId: "green", score: 10 })],
      latestSignals: { red: [makeSignal({ accountId: "red", type: "champion_change", value: 1 })] },
    });
    const result = await agent.execute(makeCtx(services));
    expect(result.outputs.inspectedAccountIds).toEqual(["red"]);
    expect(calls.escalations).toHaveLength(1);
  });
});

describe("QbrPrepAgent", () => {
  it("prepares packages only for accounts with a QBR within 48 hours, with value-based talking points", async () => {
    const soon = new Date(NOW.getTime() + 24 * 60 * 60 * 1000).toISOString();
    const far = new Date(NOW.getTime() + 10 * 24 * 60 * 60 * 1000).toISOString();
    const score = makeScore({
      accountId: "soon",
      score: 72,
      contributions: [
        {
          signalType: "feature_adoption_pct",
          label: "Feature Adoption",
          rawValue: 25,
          previousValue: 40,
          normalizedRisk: 0.75,
          weight: 30,
          weightedContribution: 22.5,
        },
      ],
    });
    const { services } = makeFakeServices({
      accounts: [
        makeAccount({ id: "soon", name: "Soon Co", nextQbrDate: soon, mrr: 4000, planTier: "enterprise" }),
        makeAccount({ id: "far", name: "Far Co", nextQbrDate: far }),
        makeAccount({ id: "none", name: "No QBR" }),
      ],
      scores: [score],
      latestSignals: {
        soon: [
          makeSignal({ accountId: "soon", type: "feature_adoption_pct", value: 25 }),
          makeSignal({ accountId: "soon", type: "open_ticket_count", value: 7 }),
        ],
      },
    });
    const agent = new QbrPrepAgent(config);
    const result = await agent.execute(makeCtx(services));

    const packages = result.outputs.packages as Record<string, { talkingPoints: string[]; supportHistory: unknown[] }>;
    expect(Object.keys(packages)).toEqual(["soon"]);
    expect(result.itemsProcessed).toBe(1);
    const points = packages.soon.talkingPoints.join(" ");
    expect(points).toContain("72");
    expect(points).toContain("Feature Adoption is at 25");
    expect(points).toContain("4000");
    expect(packages.soon.supportHistory).toHaveLength(1);
  });
});

describe("SavePlaybookAgent", () => {
  const baseData = () => ({
    accounts: [makeAccount({ id: "a1", name: "Acme", ownerUserId: "user-7" })],
    scores: [makeScore({ accountId: "a1", score: 85, id: "rs-1" })],
  });

  it("creates a critical task with 48h SLA and outreach draft above the critical threshold", async () => {
    const { services, calls } = makeFakeServices(baseData());
    const agent = new SavePlaybookAgent(config);
    const ctx = makeCtx(services, {
      trigger: "event",
      triggeredBy: EventTypes.RiskScoreCalculated,
      params: { accountId: "a1", score: 85, riskScoreId: "rs-1" },
    });

    const result = await agent.execute(ctx);

    expect(calls.drafts).toHaveLength(1);
    expect(calls.tasks).toHaveLength(1);
    const task = calls.tasks[0];
    expect(task.priority).toBe("critical");
    expect(task.suggestedOwner).toBe("user-7");
    expect(task.dueDate).toBe(new Date(NOW.getTime() + 48 * 60 * 60 * 1000).toISOString());
    expect(task.description).toContain("feature_adoption_pct");
    expect(task.outreachId).toBe(calls.drafts[0].id);
    expect(result.outputs.skipped).toBe(false);
  });

  it("skips below the critical threshold", async () => {
    const { services, calls } = makeFakeServices(baseData());
    const agent = new SavePlaybookAgent(config);
    const ctx = makeCtx(services, {
      trigger: "event",
      triggeredBy: EventTypes.RiskScoreCalculated,
      params: { accountId: "a1", score: 50, riskScoreId: "rs-1" },
    });
    const result = await agent.execute(ctx);
    expect(result.outputs.skipped).toBe(true);
    expect(result.outputs.skipReason).toBe("below_critical_threshold");
    expect(calls.tasks).toHaveLength(0);
    expect(calls.drafts).toHaveLength(0);
  });

  it("is idempotent via the alreadyHandled hook", async () => {
    const { services, calls } = makeFakeServices(baseData());
    const agent = new SavePlaybookAgent({ ...config, alreadyHandled: async (id) => id === "a1" });
    const ctx = makeCtx(services, {
      trigger: "event",
      triggeredBy: EventTypes.RiskScoreCalculated,
      params: { accountId: "a1", score: 85, riskScoreId: "rs-1" },
    });
    const result = await agent.execute(ctx);
    expect(result.outputs.skipReason).toBe("already_handled");
    expect(calls.tasks).toHaveLength(0);
  });

  it("fails validation without an accountId param", async () => {
    const { services } = makeFakeServices(baseData());
    const agent = new SavePlaybookAgent(config);
    const check = await agent.validate(makeCtx(services));
    expect(check.valid).toBe(false);
  });
});

describe("SegmentHealthAgent", () => {
  it("aggregates mrrAtRisk per segment including both amber and red accounts", async () => {
    const { services, calls } = makeFakeServices({
      accounts: [
        makeAccount({ id: "a1", industry: "Tech", mrr: 1000 }),
        makeAccount({ id: "a2", industry: "Tech", mrr: 2000 }),
        makeAccount({ id: "a3", industry: "Tech", mrr: 4000 }),
        makeAccount({ id: "a4", industry: "Retail", mrr: 8000 }),
      ],
      scores: [
        makeScore({ accountId: "a1", score: 90 }), // red: counts
        makeScore({ accountId: "a2", score: 71 }), // red: counts (> 70)
        makeScore({ accountId: "a3", score: 70 }), // amber: counts
        makeScore({ accountId: "a4", score: 30 }), // green: excluded
      ],
    });
    const agent = new SegmentHealthAgent(config);
    const result = await agent.execute(makeCtx(services));

    const tech = calls.segmentReports.find((r) => r.dimension === "industry" && r.segmentValue === "Tech");
    expect(tech).toBeDefined();
    expect(tech?.accountCount).toBe(3);
    expect(tech?.mrrAtRisk).toBe(7000);
    expect(tech?.avgRiskScore).toBeCloseTo(77, 0);
    expect(tech?.deteriorating).toBe(false); // No historical baseline
    expect(tech?.previousAvgRiskScore).toBeNull();

    const retail = calls.segmentReports.find((r) => r.dimension === "industry" && r.segmentValue === "Retail");
    expect(retail?.mrrAtRisk).toBe(0);
    expect(retail?.deteriorating).toBe(false);

    expect(result.outputs.reportCount).toBe(calls.segmentReports.length);
  });

  it("skips accounts missing a dimension value for that dimension only", async () => {
    const { services, calls } = makeFakeServices({
      accounts: [makeAccount({ id: "a1", industry: null, geography: "EMEA", mrr: 100 })],
      scores: [makeScore({ accountId: "a1", score: 50 })],
    });
    await new SegmentHealthAgent(config).execute(makeCtx(services));
    expect(calls.segmentReports.filter((r) => r.dimension === "industry")).toHaveLength(0);
    expect(calls.segmentReports.filter((r) => r.dimension === "geography")).toHaveLength(1);
  });
});
