import type { Pool } from "pg";
import type { IntegrationConfig } from "@verakis/core";

function mapIntegration(r: Record<string, unknown>): IntegrationConfig & { syncCursor: string | null } {
  return {
    id: r.id as string,
    connectorId: r.connector_id as string,
    name: r.name as string,
    enabled: Boolean(r.enabled),
    readOnly: Boolean(r.read_only),
    settings: (r.settings as Record<string, unknown>) ?? {},
    syncCursor: (r.sync_cursor as string) ?? null,
    lastSyncAt: r.last_sync_at ? (r.last_sync_at as Date).toISOString() : null,
    lastSyncStatus: r.last_sync_status as IntegrationConfig["lastSyncStatus"],
    lastSyncError: (r.last_sync_error as string) ?? null,
    createdAt: (r.created_at as Date).toISOString(),
    updatedAt: (r.updated_at as Date).toISOString(),
  };
}

export class IntegrationRepository {
  constructor(private pool: Pool) {}

  async list(): Promise<ReturnType<typeof mapIntegration>[]> {
    const r = await this.pool.query("SELECT * FROM integrations ORDER BY created_at");
    return r.rows.map(mapIntegration);
  }

  async get(id: string): Promise<ReturnType<typeof mapIntegration> | null> {
    const r = await this.pool.query("SELECT * FROM integrations WHERE id = $1", [id]);
    return r.rows[0] ? mapIntegration(r.rows[0]) : null;
  }

  async getByConnector(connectorId: string): Promise<ReturnType<typeof mapIntegration> | null> {
    const r = await this.pool.query("SELECT * FROM integrations WHERE connector_id = $1 LIMIT 1", [connectorId]);
    return r.rows[0] ? mapIntegration(r.rows[0]) : null;
  }

  async insert(i: { connectorId: string; name: string; settings: Record<string, unknown> }): Promise<ReturnType<typeof mapIntegration>> {
    const r = await this.pool.query(
      `INSERT INTO integrations (connector_id, name, settings) VALUES ($1,$2,$3) RETURNING *`,
      [i.connectorId, i.name, JSON.stringify(i.settings ?? {})]
    );
    return mapIntegration(r.rows[0]);
  }

  async update(id: string, fields: { enabled?: boolean; settings?: Record<string, unknown> }): Promise<ReturnType<typeof mapIntegration> | null> {
    const r = await this.pool.query(
      `UPDATE integrations SET
         enabled = COALESCE($2, enabled),
         settings = COALESCE($3, settings),
         sync_cursor = CASE WHEN $3::jsonb IS NULL THEN sync_cursor ELSE NULL END,
         last_sync_status = CASE WHEN $3::jsonb IS NULL THEN last_sync_status ELSE 'never' END,
         last_sync_error = CASE WHEN $3::jsonb IS NULL THEN last_sync_error ELSE NULL END,
         updated_at = now()
       WHERE id = $1 RETURNING *`,
      [id, fields.enabled ?? null, fields.settings ? JSON.stringify(fields.settings) : null]
    );
    return r.rows[0] ? mapIntegration(r.rows[0]) : null;
  }

  async recordSync(id: string, status: "success" | "failed", error: string | null, cursor: string | null): Promise<void> {
    await this.pool.query(
      `UPDATE integrations SET last_sync_at = now(), last_sync_status = $2, last_sync_error = $3,
         sync_cursor = $4, updated_at = now()
       WHERE id = $1`,
      [id, status, error, cursor]
    );
  }
}
