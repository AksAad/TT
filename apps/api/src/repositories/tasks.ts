import type { Pool } from "pg";
import type { FollowUpTask } from "@verakis/core";

function toIsoDate(v: Date | string): string {
  return v instanceof Date ? v.toLocaleDateString("sv-SE") : String(v);
}

function mapTask(r: Record<string, unknown>): FollowUpTask & {workflowId:string|null} {
  return {
    id: r.id as string,
    accountId: r.account_id as string,
    workflowId: (r.workflow_id as string) ?? null,
    outreachId: (r.outreach_id as string) ?? null,
    title: r.title as string,
    description: r.description as string,
    priority: r.priority as FollowUpTask["priority"],
    status: r.status as FollowUpTask["status"],
    dueDate: toIsoDate(r.due_date as Date),
    suggestedOwner: (r.suggested_owner as string) ?? null,
    crmSyncStatus: r.crm_sync_status as FollowUpTask["crmSyncStatus"],
    crmExternalId: (r.crm_external_id as string) ?? null,
    createdAt: (r.created_at as Date).toISOString(),
    updatedAt: (r.updated_at as Date).toISOString(),
  };
}

export class TaskRepository {
  constructor(private pool: Pool) {}

  async insert(t: {
    accountId: string;
    outreachId?: string | null;
    title: string;
    description: string;
    priority: FollowUpTask["priority"];
    dueDate: string;
    suggestedOwner?: string | null;
    crmSyncStatus?: FollowUpTask["crmSyncStatus"];
  }): Promise<FollowUpTask> {
    const r = await this.pool.query(
      `INSERT INTO tasks (account_id, outreach_id, title, description, priority, due_date, suggested_owner, crm_sync_status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [
        t.accountId,
        t.outreachId ?? null,
        t.title,
        t.description,
        t.priority,
        t.dueDate,
        t.suggestedOwner ?? null,
        t.crmSyncStatus ?? "pending",
      ]
    );
    return mapTask(r.rows[0]);
  }

  async list(filter: { accountId?: string; status?: string } = {}): Promise<FollowUpTask[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter.accountId) {
      params.push(filter.accountId);
      clauses.push(`account_id = $${params.length}`);
    }
    if (filter.status) {
      params.push(filter.status);
      clauses.push(`status = $${params.length}`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const r = await this.pool.query(`SELECT * FROM tasks ${where} ORDER BY due_date ASC, created_at DESC`, params);
    return r.rows.map(mapTask);
  }

  async get(id: string): Promise<FollowUpTask | null> {
    const r = await this.pool.query("SELECT * FROM tasks WHERE id = $1", [id]);
    return r.rows[0] ? mapTask(r.rows[0]) : null;
  }

  async update(
    id: string,
    fields: Partial<Pick<FollowUpTask, "title" | "description" | "priority" | "status" | "dueDate" | "suggestedOwner" | "crmSyncStatus" | "crmExternalId">>
  ): Promise<FollowUpTask | null> {
    const r = await this.pool.query(
      `UPDATE tasks SET
         title = COALESCE($2, title),
         description = COALESCE($3, description),
         priority = COALESCE($4, priority),
         status = COALESCE($5, status),
         due_date = COALESCE($6, due_date),
         suggested_owner = CASE WHEN $10 THEN $7 ELSE suggested_owner END,
         crm_sync_status = COALESCE($8, crm_sync_status),
         crm_external_id = COALESCE($9, crm_external_id),
         updated_at = now()
       WHERE id = $1 AND NOT EXISTS (
         SELECT FROM workspace_workflows w WHERE w.id=tasks.workflow_id AND w.canceled_at IS NOT NULL
       ) RETURNING *`,
      [
        id,
        fields.title ?? null,
        fields.description ?? null,
        fields.priority ?? null,
        fields.status ?? null,
        fields.dueDate ?? null,
        fields.suggestedOwner ?? null,
        fields.crmSyncStatus ?? null,
        fields.crmExternalId ?? null,
        fields.suggestedOwner !== undefined,
      ]
    );
    return r.rows[0] ? mapTask(r.rows[0]) : null;
  }

  async delete(id: string): Promise<boolean> {
    const r = await this.pool.query("DELETE FROM tasks WHERE id = $1", [id]);
    return (r.rowCount ?? 0) > 0;
  }

  async existsCriticalForAccountSince(accountId: string, sinceIso: string): Promise<boolean> {
    const r = await this.pool.query(
      `SELECT 1 FROM tasks WHERE account_id = $1 AND priority = 'critical' AND created_at >= $2 LIMIT 1`,
      [accountId, sinceIso]
    );
    return r.rows.length > 0;
  }
}
