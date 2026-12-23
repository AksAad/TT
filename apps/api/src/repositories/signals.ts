import type { Pool } from "pg";
import type { Signal } from "@verakis/core";

function mapSignal(r: Record<string, unknown>): Signal {
  return {
    id: r.id as string,
    accountId: r.account_id as string,
    type: r.type as string,
    value: Number(r.value),
    source: r.source as string,
    observedAt: (r.observed_at as Date).toISOString(),
    ingestedAt: (r.ingested_at as Date).toISOString(),
    metadata: (r.metadata as Record<string, unknown>) ?? {},
  };
}

export class SignalRepository {
  constructor(private pool: Pool) {}

  async insert(s: Omit<Signal, "id" | "ingestedAt">): Promise<Signal> {
    const r = await this.pool.query(
      `INSERT INTO signals (account_id, type, value, source, observed_at, metadata)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [s.accountId, s.type, s.value, s.source, s.observedAt, JSON.stringify(s.metadata ?? {})]
    );
    return mapSignal(r.rows[0]);
  }

  /** Latest signal of each type for an account. */
  async latestForAccount(accountId: string): Promise<Signal[]> {
    const r = await this.pool.query(
      `SELECT DISTINCT ON (type) * FROM signals
       WHERE account_id = $1 ORDER BY type, observed_at DESC, ingested_at DESC, id DESC`,
      [accountId]
    );
    return r.rows.map(mapSignal);
  }

  /** Read each pair together so an intervening sync cannot shift the baseline. */
  async comparisonsForAccount(accountId: string) {
    const result = await this.pool.query(
      `SELECT DISTINCT ON (type) type, value, source, observed_at,
         lead(value) OVER observations AS previous_value,
         lead(observed_at) OVER observations AS previous_at
       FROM signals WHERE account_id = $1 AND observed_at <= now()
       WINDOW observations AS (PARTITION BY type ORDER BY observed_at DESC, ingested_at DESC, id DESC)
       ORDER BY type, observed_at DESC, ingested_at DESC, id DESC`, [accountId],
    );
    return result.rows.map(row => ({
      type: row.type as string,
      source: row.source as string,
      value: Number(row.value),
      observedAt: (row.observed_at as Date).toISOString(),
      previousValue: row.previous_value == null ? null : Number(row.previous_value),
      previousAt: (row.previous_at as Date | null)?.toISOString() ?? null,
    }));
  }

  /** Second-latest value per type — used as "previous" for delta reporting. */
  async previousValuesForAccount(accountId: string): Promise<Record<string, number>> {
    const r = await this.pool.query(
      `SELECT type, value FROM (
         SELECT type, value, row_number() OVER (PARTITION BY type ORDER BY observed_at DESC, ingested_at DESC, id DESC) AS rn
         FROM signals WHERE account_id = $1
       ) t WHERE rn = 2`,
      [accountId]
    );
    const out: Record<string, number> = {};
    for (const row of r.rows) out[row.type] = Number(row.value);
    return out;
  }

  async historyForAccount(accountId: string, signalType: string, limit = 50): Promise<Signal[]> {
    const r = await this.pool.query(
      `SELECT * FROM signals WHERE account_id = $1 AND type = $2 ORDER BY observed_at DESC LIMIT $3`,
      [accountId, signalType, limit]
    );
    return r.rows.map(mapSignal);
  }
}
