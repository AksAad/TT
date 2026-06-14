/**
 * Persistence for approval policies (CLAUDE Code parity).
 *
 * A policy is a rule that says "for this user, applied to this kind on this
 * account, use this decision mode". Resolution picks the most specific match:
 *   (kind, account) > (kind, *) > (*, account) > (*, *)
 * Within a tie, the most recent policy wins.
 *
 * approve_once carries a budget_remaining that decrements per use; the gateway
 * is the only thing allowed to mutate it.
 */
import type { Pool, PoolClient } from "pg";

export type DecisionMode =
  | "require_each"
  | "approve_once"
  | "always_approve"
  | "always_require"
  | "block";

export type ActionKind =
  | "outreach.send_email"
  | "schedule.book_call"
  | "task.create"
  | "task.escalate"
  | "save.run_playbook"
  | "crm.update_field";

export interface ApprovalPolicy {
  id: string;
  ownerUserId: string;
  kind: ActionKind | null;
  accountId: string | null;
  mode: DecisionMode;
  budgetRemaining: number | null;
  expiresAt: string | null;
  reason: string;
  createdAt: string;
}

export interface NewApprovalPolicy {
  ownerUserId: string;
  kind: ActionKind | null;
  accountId: string | null;
  mode: DecisionMode;
  budgetRemaining: number | null;
  expiresAt: string | null;
  reason: string;
}

function map(r: Record<string, unknown>): ApprovalPolicy {
  return {
    id: r.id as string,
    ownerUserId: r.owner_user_id as string,
    kind: (r.kind as ActionKind | null) ?? null,
    accountId: (r.account_id as string | null) ?? null,
    mode: r.mode as DecisionMode,
    budgetRemaining: (r.budget_remaining as number | null) ?? null,
    expiresAt: (r.expires_at as Date | null)?.toISOString() ?? null,
    reason: (r.reason as string) ?? "",
    createdAt: (r.created_at as Date).toISOString(),
  };
}

export class ApprovalPolicyRepository {
  constructor(private pool: Pool) {}

  async list(ownerUserId: string): Promise<ApprovalPolicy[]> {
    const r = await this.pool.query(
      `SELECT * FROM approval_policies
        WHERE owner_user_id = $1
          AND (expires_at IS NULL OR expires_at > now())
        ORDER BY created_at DESC`,
      [ownerUserId],
    );
    return r.rows.map(map);
  }

  async insert(p: NewApprovalPolicy): Promise<ApprovalPolicy> {
    const r = await this.pool.query(
      `INSERT INTO approval_policies
         (owner_user_id, kind, account_id, mode, budget_remaining, expires_at, reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING *`,
      [p.ownerUserId, p.kind, p.accountId, p.mode, p.budgetRemaining, p.expiresAt, p.reason],
    );
    return map(r.rows[0]);
  }

  async delete(ownerUserId: string, id: string): Promise<boolean> {
    const r = await this.pool.query(
      "DELETE FROM approval_policies WHERE owner_user_id = $1 AND id = $2",
      [ownerUserId, id],
    );
    return (r.rowCount ?? 0) > 0;
  }

  /**
   * Resolve the active policy for (kind, account) under the most-specific-wins
   * rule. Returns null when no rule matches — caller defaults to require_each.
   */
  async resolve(
    ownerUserId: string,
    kind: ActionKind,
    accountId: string,
  ): Promise<ApprovalPolicy | null> {
    const r = await this.pool.query(
      `SELECT * FROM approval_policies
        WHERE owner_user_id = $1
          AND (expires_at IS NULL OR expires_at > now())
          AND (kind = $2 OR kind IS NULL)
          AND (account_id = $3 OR account_id IS NULL)
        ORDER BY
          (CASE WHEN kind = $2 AND account_id = $3 THEN 0
                WHEN kind = $2 AND account_id IS NULL THEN 1
                WHEN kind IS NULL AND account_id = $3 THEN 2
                ELSE 3 END) ASC,
          created_at DESC
        LIMIT 1`,
      [ownerUserId, kind, accountId],
    );
    return r.rows[0] ? map(r.rows[0]) : null;
  }

  /**
   * Atomically decrement the approve_once budget. Returns the post-decrement
   * value, or null if budget was already exhausted (gateway will refuse).
   * Runs in a single statement so concurrent approvals can't double-spend.
   */
  async consumeBudget(policyId: string, client?: PoolClient): Promise<number | null> {
    const exec = client ?? this.pool;
    const r = await exec.query(
      `UPDATE approval_policies
          SET budget_remaining = budget_remaining - 1
        WHERE id = $1
          AND mode = 'approve_once'
          AND budget_remaining IS NOT NULL
          AND budget_remaining > 0
        RETURNING budget_remaining`,
      [policyId],
    );
    if (r.rows.length === 0) return null;
    return r.rows[0].budget_remaining as number;
  }
}
