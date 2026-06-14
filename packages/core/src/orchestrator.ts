/**
 * ADR-004 Agentic Execution Layer — type-only contracts.
 *
 * Phase 2 introduces ActionProposal (the Recommender's output) and the
 * supporting types. Plugin/Executor contracts arrive in Phases 3+.
 *
 * These are pure data types. They live in @verakis/core so every layer
 * (repositories, services, HTTP, UI client types) references the same
 * shape, and so a future WorkflowPlugin can be implemented in any package.
 */

export type ActionKind =
  | "outreach.send_email"
  | "schedule.book_call"
  | "task.create"
  | "task.escalate"
  | "save.run_playbook"
  | "crm.update_field";

export const ACTION_KINDS: readonly ActionKind[] = [
  "outreach.send_email",
  "schedule.book_call",
  "task.create",
  "task.escalate",
  "save.run_playbook",
  "crm.update_field",
] as const;

export type ImpactMetric = "risk_score_delta" | "mrr_retained" | "task_closed";
export type ImpactBasis = "historical" | "heuristic" | "model";

export interface ExpectedImpact {
  metric: ImpactMetric;
  estimate: number;
  basis: ImpactBasis;
}

export type ApprovalDecision =
  | "approved"
  | "rejected"
  | "autonomous"
  | "blocked"
  | "edited_approved"
  | "approved_once";

export type DecisionMode =
  | "require_each"
  | "approve_once"
  | "always_approve"
  | "always_require"
  | "block";

export interface ProposalApproval {
  id: string;
  proposalId: string;
  decidedBy: string | null;
  decision: ApprovalDecision;
  reason: string;
  decidedAt: string;
}

export interface ActionProposal {
  id: string;
  accountId: string;
  kind: ActionKind;
  rationale: string;
  /** Stable ids of signals (or signal types) that justified this proposal. */
  supportingSignals: string[];
  /** [0, 1] — confidence the proposed action is the right next move. */
  confidence: number;
  expectedImpact: ExpectedImpact;
  /** Plugin-specific arguments; validated by the target WorkflowPlugin.payloadSchema. */
  payload: Record<string, unknown>;
  /** Newer proposal that replaced this one; null if currently active. */
  supersededBy: string | null;
  createdAt: string;
  /** Most recent approval decision against this proposal, if any. */
  latestApproval?: ProposalApproval | null;
}
