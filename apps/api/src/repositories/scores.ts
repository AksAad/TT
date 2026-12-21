import type { Pool } from "pg";
import type { RiskScore, SignalContribution } from "@verakis/core";

function mapScore(r: Record<string, unknown>): RiskScore {
  return {
    id: r.id as string,
    accountId: r.account_id as string,
    score: Number(r.score),
    category: r.category as RiskScore["category"],
    primaryRiskFactor: r.primary_risk_factor as string,
    contributions: (r.contributions as SignalContribution[]) ?? [],
    confidence: Number(r.confidence),
    confidenceBand: r.confidence_band as RiskScore["confidenceBand"],
    churnDefinitionId: r.churn_definition_id as string,
    modelVersion: r.model_version as string,
    calculatedAt: (r.calculated_at as Date).toISOString(),
  };
}

export class RiskScoreRepository {
  constructor(private pool: Pool) {}

  async insert(s: Omit<RiskScore, "id" | "calculatedAt">): Promise<RiskScore> {
    const r = await this.pool.query(
      `INSERT INTO risk_scores (account_id, score, category, primary_risk_factor, contributions, confidence, confidence_band, churn_definition_id, model_version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [
        s.accountId,
        s.score,
        s.category,
        s.primaryRiskFactor,
        JSON.stringify(s.contributions),
        s.confidence,
        s.confidenceBand,
        s.churnDefinitionId,
        s.modelVersion,
      ]
    );
    return mapScore(r.rows[0]);
  }

  async latest(accountId: string): Promise<RiskScore | null> {
    const r = await this.pool.query(
      "SELECT * FROM risk_scores WHERE account_id = $1 ORDER BY calculated_at DESC LIMIT 1",
      [accountId]
    );
    return r.rows[0] ? mapScore(r.rows[0]) : null;
  }

  async history(accountId: string, limit = 60): Promise<RiskScore[]> {
    const r = await this.pool.query(
      "SELECT * FROM risk_scores WHERE account_id = $1 ORDER BY calculated_at DESC LIMIT $2",
      [accountId, limit]
    );
    return r.rows.map(mapScore);
  }

  /** Latest score per account, across all accounts. */
  async allLatest(): Promise<RiskScore[]> {
    const r = await this.pool.query(
      `SELECT DISTINCT ON (account_id) * FROM risk_scores ORDER BY account_id, calculated_at DESC`
    );
    return r.rows.map(mapScore);
  }

  /** UTC day-end risk, valued at current MRR. Omit days before the first observation. */
  async exposureHistory(): Promise<Array<{ date: string; mrrAtRisk: number }>> {
    const result = await this.pool.query(`
      WITH days AS (
        SELECT (now() AT TIME ZONE 'UTC')::date - n AS day
        FROM generate_series(0, 13) AS offsets(n)
      )
      SELECT to_char(days.day, 'YYYY-MM-DD') AS day,
             round(sum(CASE WHEN latest.score >= 40 THEN a.mrr ELSE 0 END)) AS exposure
      FROM days CROSS JOIN accounts a
      JOIN LATERAL (
        SELECT s.score FROM risk_scores s
        WHERE s.account_id = a.id
          AND s.calculated_at < ((days.day + 1)::timestamp AT TIME ZONE 'UTC')
          AND s.calculated_at <= now()
        ORDER BY s.calculated_at DESC, s.id DESC LIMIT 1
      ) latest ON true
      GROUP BY days.day ORDER BY days.day
    `);
    return result.rows.map(row => ({ date: row.day, mrrAtRisk: Number(row.exposure) }));
  }

  /** Latest score per account as of a point in time (for drift / deltas). */
  async allLatestAsOf(asOf: string): Promise<RiskScore[]> {
    const r = await this.pool.query(
      `SELECT DISTINCT ON (account_id) * FROM risk_scores
       WHERE calculated_at <= $1 ORDER BY account_id, calculated_at DESC`,
      [asOf]
    );
    return r.rows.map(mapScore);
  }
}
