import type { Pool } from "pg";

export type ConnectorState = "connected" | "degraded" | "failed" | "disconnected";

export interface ConnectorHealthSnapshot {
  id: string;
  connectorId: string;
  userId: string | null;
  state: ConnectorState;
  probeAt: string;
  latencyMs: number | null;
  detail: string | null;
  recovery: string | null;
  metadata: Record<string, unknown>;
}

export interface NewHealthSnapshot {
  connectorId: string;
  userId: string | null;
  state: ConnectorState;
  latencyMs?: number | null;
  detail?: string | null;
  recovery?: string | null;
  metadata?: Record<string, unknown>;
}

function map(r: Record<string, unknown>): ConnectorHealthSnapshot {
  return {
    id: r.id as string,
    connectorId: r.connector_id as string,
    userId: (r.user_id as string | null) ?? null,
    state: r.state as ConnectorState,
    probeAt: (r.probe_at as Date).toISOString(),
    latencyMs: (r.latency_ms as number | null) ?? null,
    detail: (r.detail as string | null) ?? null,
    recovery: (r.recovery as string | null) ?? null,
    metadata: (r.metadata as Record<string, unknown>) ?? {},
  };
}

export class ConnectorHealthRepository {
  constructor(private pool: Pool) {}

  async record(s: NewHealthSnapshot): Promise<ConnectorHealthSnapshot> {
    const r = await this.pool.query(
      `INSERT INTO connector_health (connector_id, user_id, state, latency_ms, detail, recovery, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING *`,
      [
        s.connectorId,
        s.userId,
        s.state,
        s.latencyMs ?? null,
        s.detail ?? null,
        s.recovery ?? null,
        s.metadata ?? {},
      ],
    );
    return map(r.rows[0]);
  }

  /** Most recent snapshot per connector for a user (NULL user = system-wide). */
  async latestForUser(userId: string | null): Promise<ConnectorHealthSnapshot[]> {
    const r = await this.pool.query(
      `SELECT DISTINCT ON (connector_id) *
         FROM connector_health
        WHERE user_id IS NOT DISTINCT FROM $1
        ORDER BY connector_id, probe_at DESC`,
      [userId],
    );
    return r.rows.map(map);
  }
}
