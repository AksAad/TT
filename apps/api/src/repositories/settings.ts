import type { Pool } from "pg";
import type { ChurnDefinition } from "@verakis/core";

export class SettingsRepository {
  constructor(private pool: Pool) {}

  async get<T>(key: string, fallback: T): Promise<T> {
    const r = await this.pool.query("SELECT value FROM app_settings WHERE key = $1", [key]);
    return r.rows[0] ? (r.rows[0].value as T) : fallback;
  }

  async set(key: string, value: unknown): Promise<void> {
    await this.pool.query(
      `INSERT INTO app_settings (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [key, JSON.stringify(value)]
    );
  }

  async listChurnDefinitions(): Promise<ChurnDefinition[]> {
    const r = await this.pool.query("SELECT * FROM churn_definitions WHERE deleted_at IS NULL ORDER BY id");
    return r.rows.map((row) => ({
      id: row.id as string,
      name: row.name as string,
      description: row.description as string,
      rule: row.rule as string,
      active: Boolean(row.active),
    }));
  }

  async getChurnDefinition(id: string): Promise<ChurnDefinition | null> {
    const r = await this.pool.query("SELECT * FROM churn_definitions WHERE id = $1 AND deleted_at IS NULL", [id]);
    if (!r.rows[0]) return null;
    const row = r.rows[0];
    return {
      id: row.id, name: row.name, description: row.description, rule: row.rule, active: Boolean(row.active),
    };
  }

  /**
   * Soft delete — risk_scores reference churn_definitions via FK, so we never
   * hard-delete. A deleted definition disappears from listings but its scores
   * remain auditable. Cannot delete the currently-active definition.
   */
  async softDeleteChurnDefinition(id: string): Promise<{ deleted: boolean; reason?: string }> {
    const cur = await this.getChurnDefinition(id);
    if (!cur) return { deleted: false, reason: "not_found" };
    if (cur.active) return { deleted: false, reason: "is_active" };
    await this.pool.query("UPDATE churn_definitions SET deleted_at = now() WHERE id = $1", [id]);
    return { deleted: true };
  }

  async upsertChurnDefinition(def: ChurnDefinition): Promise<void> {
    await this.pool.query(
      `INSERT INTO churn_definitions (id, name, description, rule, active) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description,
         rule = EXCLUDED.rule, active = EXCLUDED.active`,
      [def.id, def.name, def.description, def.rule, def.active]
    );
  }

  async activeChurnDefinition(): Promise<ChurnDefinition | null> {
    const defs = await this.listChurnDefinitions();
    return defs.find((d) => d.active) ?? defs[0] ?? null;
  }

  async setActiveChurnDefinition(id: string): Promise<void> {
    await this.pool.query("UPDATE churn_definitions SET active = (id = $1)", [id]);
  }
}
