import type { Pool } from "pg";
import type { DriftReport, SegmentReport } from "@verakis/core";

function mapSegment(r: Record<string, unknown>): SegmentReport {
  return {
    id: r.id as string,
    dimension: r.dimension as SegmentReport["dimension"],
    segmentValue: r.segment_value as string,
    accountCount: Number(r.account_count),
    avgRiskScore: Number(r.avg_risk_score),
    previousAvgRiskScore: r.previous_avg_risk_score === null ? null : Number(r.previous_avg_risk_score),
    mrrAtRisk: Number(r.mrr_at_risk),
    deteriorating: Boolean(r.deteriorating),
    details: (r.details as Record<string, unknown>) ?? {},
    generatedAt: (r.generated_at as Date).toISOString(),
  };
}

function mapDrift(r: Record<string, unknown>): DriftReport {
  return {
    id: r.id as string,
    periodStart: (r.period_start as Date).toISOString(),
    periodEnd: (r.period_end as Date).toISOString(),
    featureImportanceShift: (r.feature_importance_shift as Record<string, number>) ?? {},
    scoreDistributionShift: Number(r.score_distribution_shift),
    cohortDrift: (r.cohort_drift as Record<string, number>) ?? {},
    predictionBehaviorChange: r.prediction_behavior_change as string,
    severity: r.severity as DriftReport["severity"],
    summary: r.summary as string,
    generatedAt: (r.generated_at as Date).toISOString(),
  };
}

export class ReportRepository {
  constructor(private pool: Pool) {}

  async insertSegmentReports(reports: Omit<SegmentReport, "id" | "generatedAt">[]): Promise<SegmentReport[]> {
    const out: SegmentReport[] = [];
    for (const s of reports) {
      const r = await this.pool.query(
        `INSERT INTO segment_reports (dimension, segment_value, account_count, avg_risk_score, previous_avg_risk_score, mrr_at_risk, deteriorating, details)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [s.dimension, s.segmentValue, s.accountCount, s.avgRiskScore, s.previousAvgRiskScore, s.mrrAtRisk, s.deteriorating, JSON.stringify(s.details ?? {})]
      );
      out.push(mapSegment(r.rows[0]));
    }
    return out;
  }

  /** Latest report batch per segment for a dimension. */
  async latestSegments(dimension?: string): Promise<SegmentReport[]> {
    const params: unknown[] = [];
    let where = "";
    if (dimension) {
      params.push(dimension);
      where = "WHERE dimension = $1";
    }
    const r = await this.pool.query(
      `SELECT DISTINCT ON (dimension, segment_value) * FROM segment_reports ${where}
       ORDER BY dimension, segment_value, generated_at DESC`,
      params
    );
    return r.rows.map(mapSegment);
  }

  async previousAvgForSegment(dimension: string, segmentValue: string): Promise<number | null> {
    const r = await this.pool.query(
      `SELECT avg_risk_score FROM segment_reports WHERE dimension = $1 AND segment_value = $2
       ORDER BY generated_at DESC LIMIT 1`,
      [dimension, segmentValue]
    );
    return r.rows[0] ? Number(r.rows[0].avg_risk_score) : null;
  }

  async insertDriftReport(d: Omit<DriftReport, "id" | "generatedAt">): Promise<DriftReport> {
    const r = await this.pool.query(
      `INSERT INTO drift_reports (period_start, period_end, feature_importance_shift, score_distribution_shift, cohort_drift, prediction_behavior_change, severity, summary)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [
        d.periodStart,
        d.periodEnd,
        JSON.stringify(d.featureImportanceShift ?? {}),
        d.scoreDistributionShift,
        JSON.stringify(d.cohortDrift ?? {}),
        d.predictionBehaviorChange,
        d.severity,
        d.summary,
      ]
    );
    return mapDrift(r.rows[0]);
  }

  async listDriftReports(limit = 20): Promise<DriftReport[]> {
    const r = await this.pool.query("SELECT * FROM drift_reports ORDER BY generated_at DESC LIMIT $1", [limit]);
    return r.rows.map(mapDrift);
  }
}
