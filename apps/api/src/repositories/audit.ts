import type { Pool } from "pg";
import type { AuditLog } from "@verakis/core";

function mapAudit(r: Record<string, unknown>): AuditLog {
  return {
    id: r.id as string,
    timestamp: (r.timestamp as Date).toISOString(),
    actorType: r.actor_type as AuditLog["actorType"],
    actorId: r.actor_id as string,
    action: r.action as string,
    trigger: r.trigger as string,
    accountId: (r.account_id as string) ?? null,
    inputs: (r.inputs as Record<string, unknown>) ?? {},
    outputs: (r.outputs as Record<string, unknown>) ?? {},
    approvalDecision: (r.approval_decision as AuditLog["approvalDecision"]) ?? null,
    outcome: r.outcome as AuditLog["outcome"],
    correlationId: (r.correlation_id as string | null) ?? null,
    promptVersion: (r.prompt_version as string | null) ?? null,
    modelVersion: (r.model_version as string | null) ?? null,
    connectorId: (r.connector_id as string | null) ?? null,
    evidenceRefs: (r.evidence_refs as Array<Record<string, unknown>> | null) ?? null,
  };
}

/**
 * Append-only audit store backed by Postgres.
 * Immutability is enforced at the database level by the audit_logs_immutable
 * trigger (UPDATE/DELETE raise). This class deliberately exposes no mutation API.
 */
export class PgAuditStore {
  constructor(private pool: Pool) {}

  async append(entry: Omit<AuditLog, "id" | "timestamp">): Promise<AuditLog> {
    const r = await this.pool.query(
      `INSERT INTO audit_logs
         (actor_type, actor_id, action, trigger, account_id, inputs, outputs,
          approval_decision, outcome,
          correlation_id, prompt_version, model_version, connector_id, evidence_refs)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
      [
        entry.actorType,
        entry.actorId,
        entry.action,
        entry.trigger,
        entry.accountId ?? null,
        JSON.stringify(entry.inputs ?? {}),
        JSON.stringify(entry.outputs ?? {}),
        entry.approvalDecision ?? null,
        entry.outcome,
        entry.correlationId ?? null,
        entry.promptVersion ?? null,
        entry.modelVersion ?? null,
        entry.connectorId ?? null,
        entry.evidenceRefs ? JSON.stringify(entry.evidenceRefs) : null,
      ]
    );
    return mapAudit(r.rows[0]);
  }

  async query(filter: {
    accountId?: string;
    actorId?: string;
    action?: string;
    from?: string;
    to?: string;
    page?: number;
    pageSize?: number;
  }): Promise<{ items: AuditLog[]; total: number }> {
    const clauses: string[] = [];
    const params: unknown[] = [];
    const add = (sql: string, v: unknown) => {
      params.push(v);
      clauses.push(sql.replace("?", `$${params.length}`));
    };
    if (filter.accountId) add("account_id = ?", filter.accountId);
    if (filter.actorId) add("actor_id = ?", filter.actorId);
    if (filter.action) add("action = ?", filter.action);
    if (filter.from) add("timestamp >= ?", filter.from);
    if (filter.to) add("timestamp <= ?", filter.to);
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const total = Number((await this.pool.query(`SELECT count(*) AS c FROM audit_logs ${where}`, params)).rows[0].c);
    const page = Math.max(1, filter.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, filter.pageSize ?? 50));
    const r = await this.pool.query(
      `SELECT * FROM audit_logs ${where} ORDER BY timestamp DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      params
    );
    return { items: r.rows.map(mapAudit), total };
  }
}
