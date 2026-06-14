import { describe, expect, it } from "vitest";
import { AuditLog, EventTypes, InMemoryEventBus, createEvent } from "@verakis/core";
import { AuditService, InMemoryAuditStore, attachAuditTrail } from "./index";

function makeEntry(overrides: Partial<Omit<AuditLog, "id" | "timestamp">> = {}): Omit<AuditLog, "id" | "timestamp"> {
  return {
    actorType: "user",
    actorId: "user-1",
    action: "outreach.approved",
    trigger: "manual",
    accountId: "acct-1",
    inputs: { draftId: "d-1", nested: { value: 1 } },
    outputs: { status: "approved" },
    approvalDecision: "approved",
    outcome: "success",
    ...overrides,
  };
}

describe("InMemoryAuditStore", () => {
  it("assigns ids and timestamps on append", async () => {
    const store = new InMemoryAuditStore(() => new Date("2026-06-11T08:00:00.000Z"));
    const entry = await store.append(makeEntry());
    expect(entry.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(entry.timestamp).toBe("2026-06-11T08:00:00.000Z");
    expect(store.list()).toHaveLength(1);
  });

  it("is immutable: mutating returned entries does not affect the store", async () => {
    const store = new InMemoryAuditStore();
    const appended = await store.append(makeEntry());

    appended.action = "tampered";
    (appended.inputs as Record<string, unknown>).draftId = "tampered";

    const [stored] = store.list();
    expect(stored.action).toBe("outreach.approved");
    expect(stored.inputs.draftId).toBe("d-1");

    // Entries returned by list are copies too.
    stored.outcome = "failure";
    expect(store.list()[0].outcome).toBe("success");
  });

  it("snapshots inputs so later mutation of the caller's object cannot rewrite history", async () => {
    const store = new InMemoryAuditStore();
    const inputs = { draftId: "d-1" };
    await store.append(makeEntry({ inputs }));
    inputs.draftId = "rewritten";
    expect(store.list()[0].inputs.draftId).toBe("d-1");
  });

  it("filters by accountId, actorId and action", async () => {
    const store = new InMemoryAuditStore();
    await store.append(makeEntry({ accountId: "acct-1", actorId: "user-1", action: "a" }));
    await store.append(makeEntry({ accountId: "acct-2", actorId: "user-2", action: "b" }));

    expect(store.list({ accountId: "acct-1" })).toHaveLength(1);
    expect(store.list({ actorId: "user-2" })).toHaveLength(1);
    expect(store.list({ action: "b" })[0].accountId).toBe("acct-2");
    expect(store.list({ accountId: "acct-1", action: "b" })).toHaveLength(0);
  });
});

describe("AuditService", () => {
  it("delegates record to the store", async () => {
    const store = new InMemoryAuditStore();
    const service = new AuditService(store);
    const entry = await service.record(makeEntry());
    expect(entry.id).toBeTruthy();
    expect(store.list()).toHaveLength(1);
  });
});

describe("attachAuditTrail", () => {
  it("records an audit entry for every published domain event", async () => {
    const bus = new InMemoryEventBus();
    const store = new InMemoryAuditStore();
    attachAuditTrail(bus, new AuditService(store));

    await bus.publish(createEvent(EventTypes.RiskScoreCalculated, { accountId: "acct-9", score: 81 }));
    await bus.publish(createEvent(EventTypes.AgentCompleted, { agentId: "morning-briefing" }));

    const entries = store.list();
    expect(entries).toHaveLength(2);

    const scoreEntry = entries.find((e) => e.action === EventTypes.RiskScoreCalculated);
    expect(scoreEntry).toBeDefined();
    expect(scoreEntry?.actorType).toBe("system");
    expect(scoreEntry?.actorId).toBe("event-bus");
    expect(scoreEntry?.accountId).toBe("acct-9");
    expect(scoreEntry?.inputs.score).toBe(81);
    expect(scoreEntry?.approvalDecision).toBeNull();
    expect(scoreEntry?.outcome).toBe("success");

    const agentEntry = entries.find((e) => e.action === EventTypes.AgentCompleted);
    expect(agentEntry?.accountId).toBeNull();
  });
});
