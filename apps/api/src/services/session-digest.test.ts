/**
 * computeDigest — "what changed since last session".
 *
 * Verifies the four facets (newRisks, improved, actionsTaken, mrrDelta) and the
 * first-login short-circuit. Uses lightweight Container/repo/pool doubles so the
 * test needs no database.
 */
import { describe, expect, it } from "vitest";
import { computeDigest, classifyActionKind } from "./session-digest";
import type { Container } from "../container";

interface FakeScore {
  accountId: string;
  score: number;
}
interface FakeAccount {
  id: string;
  name: string;
  mrr: number;
  renewalDate: string | null;
}

/**
 * Build a Container double. `latest`/`asOf` are the per-account score sets now
 * and as-of `since`. `accounts` is the account list. `execRows`/`auditRows`
 * are what the two action queries return — routed by matching the SQL text.
 */
function makeContainer(opts: {
  latest: FakeScore[];
  asOf: FakeScore[];
  accounts: FakeAccount[];
  execRows?: Array<Record<string, unknown>>;
  auditRows?: Array<Record<string, unknown>>;
}): Container {
  return {
    repos: {
      scores: {
        allLatest: async () => opts.latest,
        allLatestAsOf: async () => opts.asOf,
      },
      accounts: {
        list: async () => ({ items: opts.accounts, total: opts.accounts.length }),
      },
    },
    pool: {
      query: async (sql: string) => {
        if (sql.includes("agent_executions")) return { rows: opts.execRows ?? [] };
        if (sql.includes("audit_logs")) return { rows: opts.auditRows ?? [] };
        return { rows: [] };
      },
    },
  } as unknown as Container;
}

const SINCE = "2026-06-01T00:00:00.000Z";

describe("computeDigest", () => {
  it("returns an empty, no-activity digest on first-ever login (since=null)", async () => {
    const c = makeContainer({ latest: [], asOf: [], accounts: [] });
    const d = await computeDigest(c, "u-1", null);
    expect(d.since).toBeNull();
    expect(d.hasActivity).toBe(false);
    expect(d.newRisks).toEqual([]);
    expect(d.improved).toEqual([]);
    expect(d.actionsTaken).toEqual([]);
    expect(d.mrrDelta).toBe(0);
  });

  it("detects accounts that crossed into amber/red since last session", async () => {
    const accounts: FakeAccount[] = [
      { id: "a1", name: "Acme", mrr: 20000, renewalDate: "2026-07-01" },
      { id: "a2", name: "Globex", mrr: 5000, renewalDate: null },
    ];
    const c = makeContainer({
      // a1 was below threshold then (30), now amber (55). a2 stays low.
      asOf: [
        { accountId: "a1", score: 30 },
        { accountId: "a2", score: 10 },
      ],
      latest: [
        { accountId: "a1", score: 55 },
        { accountId: "a2", score: 10 },
      ],
      accounts,
    });
    const d = await computeDigest(c, "u-1", SINCE);
    expect(d.newRisks.map((r) => r.name)).toEqual(["Acme"]);
    expect(d.newRisks[0].band).toBe("amber");
    expect(d.newRisks[0].previousScore).toBe(30);
    expect(d.newRisks[0].currentScore).toBe(55);
    expect(d.hasActivity).toBe(true);
  });

  it("detects meaningfully improved accounts", async () => {
    const accounts: FakeAccount[] = [{ id: "a1", name: "Acme", mrr: 20000, renewalDate: null }];
    const c = makeContainer({
      asOf: [{ accountId: "a1", score: 80 }],
      latest: [{ accountId: "a1", score: 60 }], // fell 20 points, still at-risk
      accounts,
    });
    const d = await computeDigest(c, "u-1", SINCE);
    // It did not cross UP, so it counts as improved, not a new risk.
    expect(d.newRisks).toEqual([]);
    expect(d.improved.map((r) => r.name)).toEqual(["Acme"]);
    expect(d.improved[0].delta).toBe(-20);
  });

  it("computes mrrDelta as now-minus-then MRR-at-risk", async () => {
    const accounts: FakeAccount[] = [
      { id: "a1", name: "Acme", mrr: 20000, renewalDate: null },
      { id: "a2", name: "Globex", mrr: 8000, renewalDate: null },
    ];
    const c = makeContainer({
      // then: only a1 at risk (20k). now: a1 + a2 at risk (28k). delta = +8k.
      asOf: [
        { accountId: "a1", score: 50 },
        { accountId: "a2", score: 20 },
      ],
      latest: [
        { accountId: "a1", score: 50 },
        { accountId: "a2", score: 45 },
      ],
      accounts,
    });
    const d = await computeDigest(c, "u-1", SINCE);
    expect(d.mrrDelta).toBe(8000);
  });

  it("includes actions taken from agent_executions and audit logs", async () => {
    const c = makeContainer({
      latest: [],
      asOf: [],
      accounts: [],
      execRows: [
        {
          executed_at: new Date("2026-06-10T10:00:00Z"),
          tool_name: "generate_outreach",
          arguments: {},
          account_id: "a1",
          account_name: "Acme",
        },
      ],
      auditRows: [
        {
          timestamp: new Date("2026-06-11T09:00:00Z"),
          action: "call.scheduled",
          account_id: "a2",
          account_name: "Globex",
        },
      ],
    });
    const d = await computeDigest(c, "u-1", SINCE);
    expect(d.actionsTaken.length).toBe(2);
    // Sorted reverse-chron: the call (Jun 11) precedes the draft (Jun 10).
    expect(d.actionsTaken[0].kind).toBe("call");
    expect(d.actionsTaken[0].accountName).toBe("Globex");
    expect(d.actionsTaken[1].kind).toBe("outreach");
    expect(d.actionsTaken[1].title).toContain("Acme");
    expect(d.hasActivity).toBe(true);
  });
});

describe("classifyActionKind", () => {
  it("maps action verbs and tool names to coarse kinds", () => {
    expect(classifyActionKind("verakion.plan.executed.generate_outreach", "generate_outreach")).toBe("outreach");
    expect(classifyActionKind("call.scheduled")).toBe("call");
    expect(classifyActionKind("verakion.plan.executed.create_task", "create_task")).toBe("task");
    expect(classifyActionKind("something.else")).toBe("other");
  });
});
