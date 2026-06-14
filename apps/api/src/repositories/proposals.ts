/**
 * action_proposals — read/write side of the Recommender (ADR-004 Phase 2).
 *
 * Active vs. superseded: `superseded_by IS NULL` means the proposal is still
 * the latest recommendation of its kind for that account. When a new proposal
 * of the same kind is created, the previous active one is marked superseded
 * (history is preserved, never deleted — Audit-First).
 */
import type { Pool } from "pg";
import type { ActionKind, ActionProposal, ExpectedImpact } from "@verakis/core";

function mapProposal(r: Record<string, unknown>): ActionProposal {
  return {
    id: r.id as string,
    accountId: r.account_id as string,
    kind: r.kind as ActionKind,
    rationale: r.rationale as string,
    supportingSignals: (r.supporting as string[]) ?? [],
    confidence: Number(r.confidence),
    expectedImpact: r.expected_impact as ExpectedImpact,
    payload: (r.payload as Record<string, unknown>) ?? {},
    supersededBy: (r.superseded_by as string) ?? null,
    createdAt: (r.created_at as Date).toISOString(),
  };
}

export interface NewProposal {
  accountId: string;
  kind: ActionKind;
  rationale: string;
  supportingSignals: string[];
  confidence: number;
  expectedImpact: ExpectedImpact;
  payload: Record<string, unknown>;
}

export class ActionProposalRepository {
  constructor(private pool: Pool) {}

  /**
   * Insert a batch of proposals atomically and supersede any prior active
   * proposal of the same kind on the same account. Single transaction so a
   * partial fan-out can never leave the table inconsistent.
   */
  async createBatch(proposals: NewProposal[]): Promise<ActionProposal[]> {
    if (proposals.length === 0) return [];
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const created: ActionProposal[] = [];
      for (const p of proposals) {
        const inserted = await client.query(
          `INSERT INTO action_proposals
             (account_id, kind, rationale, supporting, confidence, expected_impact, payload)
           VALUES ($1,$2,$3,$4::jsonb,$5,$6::jsonb,$7::jsonb) RETURNING *`,
          [
            p.accountId,
            p.kind,
            p.rationale,
            JSON.stringify(p.supportingSignals),
            p.confidence,
            JSON.stringify(p.expectedImpact),
            JSON.stringify(p.payload),
          ],
        );
        const row = mapProposal(inserted.rows[0]);
        await client.query(
          `UPDATE action_proposals SET superseded_by = $1
            WHERE account_id = $2 AND kind = $3 AND superseded_by IS NULL AND id <> $1`,
          [row.id, p.accountId, p.kind],
        );
        created.push(row);
      }
      await client.query("COMMIT");
      return created;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async listActiveForAccount(accountId: string): Promise<ActionProposal[]> {
    const r = await this.pool.query(
      `SELECT * FROM action_proposals
         WHERE account_id = $1 AND superseded_by IS NULL
         ORDER BY confidence DESC, created_at DESC`,
      [accountId],
    );
    return r.rows.map(mapProposal);
  }

  async listHistoryForAccount(accountId: string, limit = 50): Promise<ActionProposal[]> {
    const r = await this.pool.query(
      `SELECT * FROM action_proposals
         WHERE account_id = $1
         ORDER BY created_at DESC LIMIT $2`,
      [accountId, limit],
    );
    return r.rows.map(mapProposal);
  }

  async get(id: string): Promise<ActionProposal | null> {
    const r = await this.pool.query("SELECT * FROM action_proposals WHERE id = $1", [id]);
    return r.rows[0] ? mapProposal(r.rows[0]) : null;
  }

  /**
   * Cross-account active proposals for the Inbox view (Phase B/C).
   * Caller is responsible for filtering by status (pending/approved/...).
   */
  async listActive(limit = 200): Promise<ActionProposal[]> {
    const r = await this.pool.query(
      `SELECT * FROM action_proposals
         WHERE superseded_by IS NULL
         ORDER BY confidence DESC, created_at DESC
         LIMIT $1`,
      [limit],
    );
    return r.rows.map(mapProposal);
  }
}
