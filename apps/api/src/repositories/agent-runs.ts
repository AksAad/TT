import type { Pool } from "pg";
import type { AgentRun } from "@verakis/core";

function mapRun(r: Record<string, unknown>): AgentRun & { summary: string | null; progressState: string | null } {
  return {
    id: r.id as string,
    agentId: r.agent_id as string,
    trigger: r.trigger as AgentRun["trigger"],
    status: r.status as AgentRun["status"],
    inputSummary: (r.input_summary as Record<string, unknown>) ?? {},
    outputSummary: (r.output_summary as Record<string, unknown>) ?? {},
    error: (r.error as string) ?? null,
    startedAt: (r.started_at as Date).toISOString(),
    finishedAt: r.finished_at ? (r.finished_at as Date).toISOString() : null,
    durationMs: r.duration_ms === null || r.duration_ms === undefined ? null : Number(r.duration_ms),
    summary: (r.summary as string) ?? null,
    progressState: (r.progress_state as string) ?? null,
  };
}

export class AgentRunRepository {
  constructor(private pool: Pool) {}

  async start(agentId: string, trigger: AgentRun["trigger"], inputSummary: Record<string, unknown>): Promise<AgentRun> {
    const r = await this.pool.query(
      `INSERT INTO agent_runs (agent_id, trigger, status, input_summary) VALUES ($1,$2,'running',$3) RETURNING *`,
      [agentId, trigger, JSON.stringify(inputSummary)]
    );
    return mapRun(r.rows[0]);
  }

  async finish(id: string, status: AgentRun["status"], outputSummary: Record<string, unknown>, error: string | null, summary: string | null = null): Promise<AgentRun | null> {
    const r = await this.pool.query(
      `UPDATE agent_runs SET status = $2, output_summary = $3, error = $4, summary = $5,
         progress_state = $6, finished_at = now(),
         duration_ms = EXTRACT(EPOCH FROM (now() - started_at)) * 1000
       WHERE id = $1 RETURNING *`,
      [id, status, JSON.stringify(outputSummary), error, summary, status]
    );
    return r.rows[0] ? mapRun(r.rows[0]) : null;
  }

  async updateProgress(id: string, state: string): Promise<void> {
    await this.pool.query("UPDATE agent_runs SET progress_state = $2 WHERE id = $1", [id, state]);
  }

  async list(filter: { agentId?: string; limit?: number } = {}): Promise<AgentRun[]> {
    const params: unknown[] = [];
    let where = "";
    if (filter.agentId) {
      params.push(filter.agentId);
      where = "WHERE agent_id = $1";
    }
    const r = await this.pool.query(
      `SELECT * FROM agent_runs ${where} ORDER BY started_at DESC LIMIT ${Math.min(200, filter.limit ?? 50)}`,
      params
    );
    return r.rows.map(mapRun);
  }

  async latestForAgent(agentId: string): Promise<AgentRun | null> {
    const r = await this.pool.query(
      "SELECT * FROM agent_runs WHERE agent_id = $1 ORDER BY started_at DESC LIMIT 1",
      [agentId]
    );
    return r.rows[0] ? mapRun(r.rows[0]) : null;
  }

  async isRunning(agentId: string): Promise<boolean> {
    const r = await this.pool.query(
      "SELECT 1 FROM agent_runs WHERE agent_id = $1 AND status = 'running' LIMIT 1",
      [agentId]
    );
    return r.rows.length > 0;
  }
}
