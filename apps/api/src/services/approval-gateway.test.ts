import { describe, expect, it } from "vitest";
import { ApprovalGateway } from "./approval-gateway";
import type {
  ApprovalPolicy,
  ApprovalPolicyRepository,
  ActionKind,
  DecisionMode,
} from "../repositories/approval-policies";

function makePolicy(mode: DecisionMode, overrides: Partial<ApprovalPolicy> = {}): ApprovalPolicy {
  return {
    id: overrides.id ?? "p1",
    ownerUserId: "u1",
    kind: overrides.kind ?? "outreach.send_email",
    accountId: overrides.accountId ?? null,
    mode,
    budgetRemaining: overrides.budgetRemaining ?? null,
    expiresAt: null,
    reason: overrides.reason ?? "",
    createdAt: new Date().toISOString(),
  };
}

class StubPolicies implements Pick<ApprovalPolicyRepository, "resolve" | "consumeBudget"> {
  constructor(
    private policy: ApprovalPolicy | null,
    private consumeResult: number | null = 0,
  ) {}
  async resolve(): Promise<ApprovalPolicy | null> {
    return this.policy;
  }
  async consumeBudget(): Promise<number | null> {
    return this.consumeResult;
  }
}

const ctx = (kind: ActionKind = "outreach.send_email") => ({
  ownerUserId: "u1",
  proposalId: "pr1",
  kind,
  accountId: "acct1",
});

describe("ApprovalGateway", () => {
  it("defaults to manual approval when no policy matches", async () => {
    const g = new ApprovalGateway(new StubPolicies(null) as unknown as ApprovalPolicyRepository);
    const r = await g.decideApprove({ ...ctx(), note: "go" });
    expect(r.decision).toBe("approved");
    expect(r.policyId).toBeNull();
  });

  it("returns blocked when policy.mode === block", async () => {
    const policy = makePolicy("block", { reason: "kill switch" });
    const g = new ApprovalGateway(new StubPolicies(policy) as unknown as ApprovalPolicyRepository);
    const r = await g.decideApprove(ctx());
    expect(r.decision).toBe("blocked");
    expect(r.reason).toBe("kill switch");
  });

  it("emits autonomous decision for always_approve", async () => {
    const policy = makePolicy("always_approve", { reason: "trusted" });
    const g = new ApprovalGateway(new StubPolicies(policy) as unknown as ApprovalPolicyRepository);
    const r = await g.decideApprove(ctx());
    expect(r.decision).toBe("autonomous");
  });

  it("consumes approve_once budget and returns approved_once", async () => {
    const policy = makePolicy("approve_once", { budgetRemaining: 3 });
    const g = new ApprovalGateway(
      new StubPolicies(policy, 2) as unknown as ApprovalPolicyRepository,
    );
    const r = await g.decideApprove(ctx());
    expect(r.decision).toBe("approved_once");
    expect(r.budgetAfter).toBe(2);
  });

  it("falls back to plain approved when approve_once budget is exhausted", async () => {
    const policy = makePolicy("approve_once", { budgetRemaining: 0 });
    const g = new ApprovalGateway(
      new StubPolicies(policy, null) as unknown as ApprovalPolicyRepository,
    );
    const r = await g.decideApprove(ctx());
    expect(r.decision).toBe("approved");
    expect(r.budgetAfter).toBe(0);
  });

  it("returns edited_approved when caller passed edited=true under require_each", async () => {
    const g = new ApprovalGateway(new StubPolicies(null) as unknown as ApprovalPolicyRepository);
    const r = await g.decideApprove({ ...ctx(), edited: true });
    expect(r.decision).toBe("edited_approved");
  });

  it("rejects regardless of policy", () => {
    const g = new ApprovalGateway({} as ApprovalPolicyRepository);
    const r = g.decideReject({ ...ctx(), note: "not now" });
    expect(r.decision).toBe("rejected");
    expect(r.reason).toBe("not now");
  });
});
