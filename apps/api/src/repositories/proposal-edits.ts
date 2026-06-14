import type { Pool } from "pg";

export interface ProposalEdit {
  id: string;
  proposalId: string;
  editedBy: string;
  beforePayload: Record<string, unknown>;
  afterPayload: Record<string, unknown>;
  diffSummary: string;
  editedAt: string;
}

export interface NewProposalEdit {
  proposalId: string;
  editedBy: string;
  beforePayload: Record<string, unknown>;
  afterPayload: Record<string, unknown>;
  diffSummary: string;
}

function map(r: Record<string, unknown>): ProposalEdit {
  return {
    id: r.id as string,
    proposalId: r.proposal_id as string,
    editedBy: r.edited_by as string,
    beforePayload: r.before_payload as Record<string, unknown>,
    afterPayload: r.after_payload as Record<string, unknown>,
    diffSummary: r.diff_summary as string,
    editedAt: (r.edited_at as Date).toISOString(),
  };
}

export class ProposalEditRepository {
  constructor(private pool: Pool) {}

  async insert(e: NewProposalEdit): Promise<ProposalEdit> {
    const r = await this.pool.query(
      `INSERT INTO proposal_edits
         (proposal_id, edited_by, before_payload, after_payload, diff_summary)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING *`,
      [e.proposalId, e.editedBy, e.beforePayload, e.afterPayload, e.diffSummary],
    );
    return map(r.rows[0]);
  }

  async listForProposal(proposalId: string): Promise<ProposalEdit[]> {
    const r = await this.pool.query(
      "SELECT * FROM proposal_edits WHERE proposal_id = $1 ORDER BY edited_at DESC",
      [proposalId],
    );
    return r.rows.map(map);
  }
}
