import type { Pool } from "pg";
import type { Counterfactual, Narrative, OutreachDraft } from "@verakis/core";

function mapNarrative(r: Record<string, unknown>): Narrative {
  return {
    id: r.id as string,
    accountId: r.account_id as string,
    riskScoreId: r.risk_score_id as string,
    text: r.text as string,
    explanationConfidence: Number(r.explanation_confidence),
    reasoningInputs: (r.reasoning_inputs as Record<string, unknown>) ?? {},
    generatedBy: r.generated_by as string,
    createdAt: (r.created_at as Date).toISOString(),
  };
}

function mapCounterfactual(r: Record<string, unknown>): Counterfactual {
  return {
    id: r.id as string,
    accountId: r.account_id as string,
    riskScoreId: r.risk_score_id as string,
    signalType: r.signal_type as string,
    currentState: r.current_state as string,
    targetState: r.target_state as string,
    currentValue: Number(r.current_value),
    targetValue: Number(r.target_value),
    projectedScore: Number(r.projected_score),
    expectedImpact: r.expected_impact as string,
    createdAt: (r.created_at as Date).toISOString(),
  };
}

function mapOutreach(r: Record<string, unknown>): OutreachDraft {
  return {
    id: r.id as string,
    accountId: r.account_id as string,
    riskScoreId: (r.risk_score_id as string) ?? null,
    subject: r.subject as string,
    body: r.body as string,
    status: r.status as OutreachDraft["status"],
    reasoningInputs: (r.reasoning_inputs as Record<string, unknown>) ?? {},
    generatedBy: r.generated_by as string,
    approvedBy: (r.approved_by as string) ?? null,
    approvedAt: r.approved_at ? (r.approved_at as Date).toISOString() : null,
    createdAt: (r.created_at as Date).toISOString(),
    updatedAt: (r.updated_at as Date).toISOString(),
  };
}

export class NarrativeRepository {
  constructor(private pool: Pool) {}
  async insert(n: Omit<Narrative, "id" | "createdAt">): Promise<Narrative> {
    const r = await this.pool.query(
      `INSERT INTO narratives (account_id, risk_score_id, text, explanation_confidence, reasoning_inputs, generated_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [n.accountId, n.riskScoreId, n.text, n.explanationConfidence, JSON.stringify(n.reasoningInputs), n.generatedBy]
    );
    return mapNarrative(r.rows[0]);
  }
  async latest(accountId: string): Promise<Narrative | null> {
    const r = await this.pool.query(
      "SELECT * FROM narratives WHERE account_id = $1 ORDER BY created_at DESC LIMIT 1",
      [accountId]
    );
    return r.rows[0] ? mapNarrative(r.rows[0]) : null;
  }
  async history(accountId: string, limit = 20): Promise<Narrative[]> {
    const r = await this.pool.query(
      "SELECT * FROM narratives WHERE account_id = $1 ORDER BY created_at DESC LIMIT $2",
      [accountId, limit]
    );
    return r.rows.map(mapNarrative);
  }
}

export class CounterfactualRepository {
  constructor(private pool: Pool) {}
  async insert(c: Omit<Counterfactual, "id" | "createdAt">): Promise<Counterfactual> {
    const r = await this.pool.query(
      `INSERT INTO counterfactuals (account_id, risk_score_id, signal_type, current_state, target_state, current_value, target_value, projected_score, expected_impact)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [c.accountId, c.riskScoreId, c.signalType, c.currentState, c.targetState, c.currentValue, c.targetValue, c.projectedScore, c.expectedImpact]
    );
    return mapCounterfactual(r.rows[0]);
  }
  async latest(accountId: string): Promise<Counterfactual | null> {
    const r = await this.pool.query(
      "SELECT * FROM counterfactuals WHERE account_id = $1 ORDER BY created_at DESC LIMIT 1",
      [accountId]
    );
    return r.rows[0] ? mapCounterfactual(r.rows[0]) : null;
  }
}

export class OutreachRepository {
  constructor(private pool: Pool) {}
  async insert(o: Omit<OutreachDraft, "id" | "createdAt" | "updatedAt" | "approvedBy" | "approvedAt">): Promise<OutreachDraft> {
    const r = await this.pool.query(
      `INSERT INTO outreach_drafts (account_id, risk_score_id, subject, body, status, reasoning_inputs, generated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [o.accountId, o.riskScoreId, o.subject, o.body, o.status, JSON.stringify(o.reasoningInputs), o.generatedBy]
    );
    return mapOutreach(r.rows[0]);
  }
  async get(id: string): Promise<OutreachDraft | null> {
    const r = await this.pool.query("SELECT * FROM outreach_drafts WHERE id = $1", [id]);
    return r.rows[0] ? mapOutreach(r.rows[0]) : null;
  }
  async latest(accountId: string): Promise<OutreachDraft | null> {
    const r = await this.pool.query(
      "SELECT * FROM outreach_drafts WHERE account_id = $1 ORDER BY created_at DESC LIMIT 1",
      [accountId]
    );
    return r.rows[0] ? mapOutreach(r.rows[0]) : null;
  }
  async history(accountId: string, limit = 20): Promise<OutreachDraft[]> {
    const r = await this.pool.query(
      "SELECT * FROM outreach_drafts WHERE account_id = $1 ORDER BY created_at DESC LIMIT $2",
      [accountId, limit]
    );
    return r.rows.map(mapOutreach);
  }
  async updateContent(id: string, fields: { subject?: string; body?: string }): Promise<OutreachDraft | null> {
    const r = await this.pool.query(
      `UPDATE outreach_drafts SET
         subject = COALESCE($2, subject),
         body = COALESCE($3, body),
         status = CASE WHEN status = 'draft' THEN 'edited' ELSE status END,
         updated_at = now()
       WHERE id = $1 AND status IN ('draft','edited') RETURNING *`,
      [id, fields.subject ?? null, fields.body ?? null]
    );
    return r.rows[0] ? mapOutreach(r.rows[0]) : null;
  }
  async decide(id: string, decision: "approved" | "rejected", userId: string): Promise<OutreachDraft | null> {
    const r = await this.pool.query(
      `UPDATE outreach_drafts SET status = $2, approved_by = $3, approved_at = now(), updated_at = now()
       WHERE id = $1 AND status IN ('draft','edited') RETURNING *`,
      [id, decision, userId]
    );
    return r.rows[0] ? mapOutreach(r.rows[0]) : null;
  }
}
