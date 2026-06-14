/**
 * ApprovalGateway — the single decision point for any agentic action.
 *
 * Six decision modes (CLAUDE Code parity):
 *   require_each      — human must approve each time (default behaviour)
 *   approve_once      — pre-approved for the next N uses of (kind, account)
 *   always_approve    — autonomous for this scope (kind, account)
 *   always_require    — never autonomous regardless of upstream confidence
 *   block             — refuse outright (kill switch)
 *   edit_before       — represented at the *call* site, not stored as a mode:
 *                      the caller passes the edited payload, gateway treats it
 *                      as a manual approval with `edited_approved` decision.
 *
 * Outputs are deterministic given (policy, proposal). The HTTP layer is the
 * only place that calls this; tests can exercise it directly with stubs.
 */
import type {
  ApprovalPolicy,
  ApprovalPolicyRepository,
  ActionKind,
  DecisionMode,
} from "../repositories/approval-policies";

export type GatewayDecision =
  | "approved"
  | "edited_approved"
  | "approved_once"
  | "rejected"
  | "autonomous"
  | "blocked";

export interface GatewayOutcome {
  decision: GatewayDecision;
  reason: string;
  policyId: string | null;
  budgetAfter: number | null;
}

export interface GatewayContext {
  ownerUserId: string;
  proposalId: string;
  kind: ActionKind;
  accountId: string;
  /** Approver's note (manual approve) or rejection reason. */
  note?: string;
  /** True when the caller explicitly used Edit-Before-Approve. */
  edited?: boolean;
}

export class ApprovalGateway {
  constructor(private policies: ApprovalPolicyRepository) {}

  async decideApprove(ctx: GatewayContext): Promise<GatewayOutcome> {
    const policy = await this.policies.resolve(ctx.ownerUserId, ctx.kind, ctx.accountId);
    if (policy?.mode === "block") {
      return {
        decision: "blocked",
        reason: policy.reason || "Blocked by policy",
        policyId: policy.id,
        budgetAfter: null,
      };
    }
    if (policy?.mode === "approve_once") {
      const remaining = await this.policies.consumeBudget(policy.id);
      if (remaining === null) {
        return {
          decision: "approved",
          reason:
            ctx.note || "Approve-once budget was exhausted; treating as manual approval.",
          policyId: policy.id,
          budgetAfter: 0,
        };
      }
      return {
        decision: "approved_once",
        reason: ctx.note || `Pre-approved by policy (${remaining} use(s) remaining)`,
        policyId: policy.id,
        budgetAfter: remaining,
      };
    }
    if (policy?.mode === "always_approve") {
      // Autonomous path — gateway is recording the decision, no human present.
      // Caller still has to write the audit row with actor='system' or 'agent'.
      return {
        decision: "autonomous",
        reason: ctx.note || policy.reason || "Always-approve policy",
        policyId: policy.id,
        budgetAfter: null,
      };
    }
    // require_each, always_require, or no policy at all — manual approval.
    return {
      decision: ctx.edited ? "edited_approved" : "approved",
      reason: ctx.note ?? (ctx.edited ? "Approved after edit" : "Approved"),
      policyId: policy?.id ?? null,
      budgetAfter: null,
    };
  }

  decideReject(ctx: GatewayContext): GatewayOutcome {
    return {
      decision: "rejected",
      reason: ctx.note ?? "Rejected",
      policyId: null,
      budgetAfter: null,
    };
  }
}

export type { ActionKind, DecisionMode };
