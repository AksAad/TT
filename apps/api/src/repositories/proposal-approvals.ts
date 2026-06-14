/**
 * proposal_approvals — Phase 3 of ADR-004.
 *
 * Records the Approval Gate's decision for a given proposal. `decided_by` is
 * always populated in manual mode (the user who clicked Approve/Reject); it
 * will be NULL for autonomous-mode decisions when that arrives in Phase 7.
 */
import type { Pool } from "pg";

export type ApprovalDecision =
  | "approved"
  | "rejected"
  | "autonomous"
  | "blocked"
  | "edited_approved"
  | "approved_once";

export interface ProposalApproval {
  id: string;
  proposalId: string;
  decidedBy: string | null;
  decision: ApprovalDecision;
  reason: string;
  decidedAt: string;
}

function mapApproval(r: Record<string, unknown>): ProposalApproval {
  return {
    id: r.id as string,
    proposalId: r.proposal_id as string,
    decidedBy: (r.decided_by as string) ?? null,
    decision: r.decision as ApprovalDecision,
    reason: r.reason as string,
    decidedAt: (r.decided_at as Date).toISOString(),
  };
}

export class ProposalApprovalRepository {
  constructor(private pool: Pool) {}

  async record(input: {
    proposalId: string;
    decidedBy: string | null;
    decision: ApprovalDecision;
    reason: string;
  }): Promise<ProposalApproval> {
    const r = await this.pool.query(
      `INSERT INTO proposal_approvals (proposal_id, decided_by, decision, reason)
       VALUES ($1,$2,$3,$4) RETURNING *`,
      [input.proposalId, input.decidedBy, input.decision, input.reason],
    );
    return mapApproval(r.rows[0]);
  }

  async latestForProposal(proposalId: string): Promise<ProposalApproval | null> {
    const r = await this.pool.query(
      `SELECT * FROM proposal_approvals WHERE proposal_id = $1 ORDER BY decided_at DESC LIMIT 1`,
      [proposalId],
    );
    return r.rows[0] ? mapApproval(r.rows[0]) : null;
  }

  async listByProposalIds(proposalIds: string[]): Promise<ProposalApproval[]> {
    if (proposalIds.length === 0) return [];
    const r = await this.pool.query(
      `SELECT DISTINCT ON (proposal_id) * FROM proposal_approvals
         WHERE proposal_id = ANY($1::uuid[])
         ORDER BY proposal_id, decided_at DESC`,
      [proposalIds],
    );
    return r.rows.map(mapApproval);
  }
}
