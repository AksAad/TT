/**
 * Verakion persistence — chat threads / messages / memory / plans / executions.
 *
 * Everything is keyed off user_id so each CSM has their own private conversation
 * history and memory. Tools that execute side-effects on shared resources
 * (accounts, outreach) write their own audit rows separately.
 */
import type { Pool } from "pg";

// ----- chat threads -----

export interface ChatThread {
  id: string;
  userId: string;
  title: string;
  /**
   * Short LLM-generated summary of the conversation (1-2 sentences). NULL
   * until the thread crosses the auto-summarise threshold (6 messages) or
   * the user explicitly requests it. Surfaced in the FE history sidebar.
   */
  summary: string | null;
  pinned: boolean;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

function mapThread(r: Record<string, unknown>): ChatThread {
  return {
    id: r.id as string,
    userId: r.user_id as string,
    title: r.title as string,
    summary: (r.thread_summary as string | null) ?? null,
    pinned: r.pinned as boolean,
    archived: r.archived as boolean,
    createdAt: (r.created_at as Date).toISOString(),
    updatedAt: (r.updated_at as Date).toISOString(),
  };
}

export class ChatThreadRepository {
  constructor(private pool: Pool) {}

  async create(userId: string, title: string): Promise<ChatThread> {
    const r = await this.pool.query(
      `INSERT INTO chat_threads (user_id, title) VALUES ($1,$2) RETURNING *`,
      [userId, title],
    );
    return mapThread(r.rows[0]);
  }

  async list(userId: string, opts: { includeArchived?: boolean } = {}): Promise<ChatThread[]> {
    const r = await this.pool.query(
      `SELECT * FROM chat_threads
        WHERE user_id = $1 AND (archived = false OR $2 = true)
        ORDER BY pinned DESC, updated_at DESC LIMIT 100`,
      [userId, opts.includeArchived ?? false],
    );
    return r.rows.map(mapThread);
  }

  async get(userId: string, id: string): Promise<ChatThread | null> {
    const r = await this.pool.query(
      `SELECT * FROM chat_threads WHERE id = $1 AND user_id = $2`,
      [id, userId],
    );
    return r.rows[0] ? mapThread(r.rows[0]) : null;
  }

  async touch(id: string): Promise<void> {
    await this.pool.query(
      `UPDATE chat_threads SET updated_at = now() WHERE id = $1`,
      [id],
    );
  }

  async rename(userId: string, id: string, title: string): Promise<ChatThread | null> {
    const r = await this.pool.query(
      `UPDATE chat_threads SET title = $3, updated_at = now()
        WHERE id = $1 AND user_id = $2 RETURNING *`,
      [id, userId, title],
    );
    return r.rows[0] ? mapThread(r.rows[0]) : null;
  }

  async archive(userId: string, id: string): Promise<boolean> {
    const r = await this.pool.query(
      `UPDATE chat_threads SET archived = true, updated_at = now()
        WHERE id = $1 AND user_id = $2`,
      [id, userId],
    );
    return (r.rowCount ?? 0) > 0;
  }

  /**
   * Persist a 1-2 sentence LLM summary. Returns the updated thread row or
   * null if the (userId, id) combination did not match.
   */
  async setSummary(userId: string, id: string, summary: string): Promise<ChatThread | null> {
    const r = await this.pool.query(
      `UPDATE chat_threads
          SET thread_summary = $3, updated_at = updated_at
        WHERE id = $1 AND user_id = $2
        RETURNING *`,
      [id, userId, summary],
    );
    return r.rows[0] ? mapThread(r.rows[0]) : null;
  }

  /**
   * Count messages on a thread — used by the auto-summarise debounce in the
   * SSE stream to decide whether the >6-message threshold has been crossed.
   */
  async messageCount(id: string): Promise<number> {
    const r = await this.pool.query(
      `SELECT COUNT(*)::int AS n FROM chat_messages WHERE thread_id = $1`,
      [id],
    );
    return (r.rows[0]?.n as number) ?? 0;
  }
}

// ----- chat messages -----

export type ChatRole = "user" | "assistant" | "system" | "tool";

export interface ToolCall {
  toolName: string;
  arguments: Record<string, unknown>;
  planId?: string | null;
}

export interface ChatMessage {
  id: string;
  threadId: string;
  role: ChatRole;
  content: string;
  toolCalls: ToolCall[];
  planId: string | null;
  /** Orchestrator run that produced this (assistant) message; null otherwise. */
  runId: string | null;
  modelVersion: string | null;
  promptVersion: string | null;
  createdAt: string;
}

function mapMessage(r: Record<string, unknown>): ChatMessage {
  return {
    id: r.id as string,
    threadId: r.thread_id as string,
    role: r.role as ChatRole,
    content: r.content as string,
    toolCalls: (r.tool_calls as ToolCall[]) ?? [],
    planId: (r.plan_id as string | null) ?? null,
    runId: (r.run_id as string | null) ?? null,
    modelVersion: (r.model_version as string | null) ?? null,
    promptVersion: (r.prompt_version as string | null) ?? null,
    createdAt: (r.created_at as Date).toISOString(),
  };
}

export interface NewChatMessage {
  threadId: string;
  role: ChatRole;
  content: string;
  toolCalls?: ToolCall[];
  planId?: string | null;
  runId?: string | null;
  modelVersion?: string | null;
  promptVersion?: string | null;
}

export class ChatMessageRepository {
  constructor(private pool: Pool) {}

  async insert(m: NewChatMessage): Promise<ChatMessage> {
    const r = await this.pool.query(
      `INSERT INTO chat_messages (thread_id, role, content, tool_calls, plan_id, run_id, model_version, prompt_version)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8)
       RETURNING *`,
      [
        m.threadId,
        m.role,
        m.content,
        JSON.stringify(m.toolCalls ?? []),
        m.planId ?? null,
        m.runId ?? null,
        m.modelVersion ?? null,
        m.promptVersion ?? null,
      ],
    );
    return mapMessage(r.rows[0]);
  }

  async listForThread(threadId: string, limit = 200): Promise<ChatMessage[]> {
    const r = await this.pool.query(
      `SELECT * FROM chat_messages WHERE thread_id = $1 ORDER BY created_at ASC LIMIT $2`,
      [threadId, limit],
    );
    return r.rows.map(mapMessage);
  }
}

// ----- agent memory -----

export type MemoryKind = "preference" | "fact" | "workflow" | "approval";

export interface AgentMemory {
  id: string;
  userId: string;
  kind: MemoryKind;
  key: string;
  value: unknown;
  expiresAt: string | null;
  sourceThreadId: string | null;
  createdAt: string;
  updatedAt: string;
}

function mapMemory(r: Record<string, unknown>): AgentMemory {
  return {
    id: r.id as string,
    userId: r.user_id as string,
    kind: r.kind as MemoryKind,
    key: r.key as string,
    value: r.value,
    expiresAt: (r.expires_at as Date | null)?.toISOString() ?? null,
    sourceThreadId: (r.source_thread_id as string | null) ?? null,
    createdAt: (r.created_at as Date).toISOString(),
    updatedAt: (r.updated_at as Date).toISOString(),
  };
}

export class AgentMemoryRepository {
  constructor(private pool: Pool) {}

  async upsert(
    userId: string,
    kind: MemoryKind,
    key: string,
    value: unknown,
    opts: { expiresAt?: Date | null; sourceThreadId?: string | null } = {},
  ): Promise<AgentMemory> {
    const r = await this.pool.query(
      `INSERT INTO agent_memory (user_id, kind, key, value, expires_at, source_thread_id)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6)
       ON CONFLICT (user_id, kind, key) DO UPDATE SET
         value = EXCLUDED.value,
         expires_at = EXCLUDED.expires_at,
         source_thread_id = COALESCE(EXCLUDED.source_thread_id, agent_memory.source_thread_id),
         updated_at = now()
       RETURNING *`,
      [userId, kind, key, JSON.stringify(value), opts.expiresAt ?? null, opts.sourceThreadId ?? null],
    );
    return mapMemory(r.rows[0]);
  }

  async list(userId: string, kind?: MemoryKind): Promise<AgentMemory[]> {
    const r = kind
      ? await this.pool.query(
          `SELECT * FROM agent_memory
            WHERE user_id = $1 AND kind = $2 AND (expires_at IS NULL OR expires_at > now())
            ORDER BY updated_at DESC LIMIT 200`,
          [userId, kind],
        )
      : await this.pool.query(
          `SELECT * FROM agent_memory
            WHERE user_id = $1 AND (expires_at IS NULL OR expires_at > now())
            ORDER BY updated_at DESC LIMIT 200`,
          [userId],
        );
    return r.rows.map(mapMemory);
  }

  async delete(userId: string, kind: MemoryKind, key: string): Promise<boolean> {
    const r = await this.pool.query(
      `DELETE FROM agent_memory WHERE user_id = $1 AND kind = $2 AND key = $3`,
      [userId, kind, key],
    );
    return (r.rowCount ?? 0) > 0;
  }
}

// ----- agent plans + executions -----

export type PlanStatus =
  | "proposed"
  | "approved"
  | "approved_once"
  | "autonomous"
  | "executing"
  | "executed"
  | "failed"
  | "rejected"
  | "cancelled"
  | "blocked";

export interface AgentPlan {
  id: string;
  threadId: string;
  messageId: string | null;
  userId: string;
  toolName: string;
  arguments: Record<string, unknown>;
  preview: string;
  rationale: string;
  confidence: number;
  supporting: string[];
  expectedImpact: Record<string, unknown> | null;
  status: PlanStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionReason: string | null;
  createdAt: string;
}

function mapPlan(r: Record<string, unknown>): AgentPlan {
  return {
    id: r.id as string,
    threadId: r.thread_id as string,
    messageId: (r.message_id as string | null) ?? null,
    userId: r.user_id as string,
    toolName: r.tool_name as string,
    arguments: (r.arguments as Record<string, unknown>) ?? {},
    preview: r.preview as string,
    rationale: (r.rationale as string) ?? "",
    confidence: Number(r.confidence),
    supporting: (r.supporting as string[]) ?? [],
    expectedImpact: (r.expected_impact as Record<string, unknown>) ?? null,
    status: r.status as PlanStatus,
    decidedBy: (r.decided_by as string | null) ?? null,
    decidedAt: (r.decided_at as Date | null)?.toISOString() ?? null,
    decisionReason: (r.decision_reason as string | null) ?? null,
    createdAt: (r.created_at as Date).toISOString(),
  };
}

export interface NewAgentPlan {
  threadId: string;
  messageId?: string | null;
  userId: string;
  toolName: string;
  arguments: Record<string, unknown>;
  preview: string;
  rationale?: string;
  confidence?: number;
  supporting?: string[];
  expectedImpact?: Record<string, unknown> | null;
}

export class AgentPlanRepository {
  constructor(private pool: Pool) {}

  async insert(p: NewAgentPlan): Promise<AgentPlan> {
    const r = await this.pool.query(
      `INSERT INTO agent_plans
         (thread_id, message_id, user_id, tool_name, arguments, preview, rationale, confidence, supporting, expected_impact)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9::jsonb,$10::jsonb)
       RETURNING *`,
      [
        p.threadId,
        p.messageId ?? null,
        p.userId,
        p.toolName,
        JSON.stringify(p.arguments),
        p.preview,
        p.rationale ?? "",
        p.confidence ?? 0.5,
        JSON.stringify(p.supporting ?? []),
        p.expectedImpact ? JSON.stringify(p.expectedImpact) : null,
      ],
    );
    return mapPlan(r.rows[0]);
  }

  async setStatus(
    id: string,
    status: PlanStatus,
    opts: { decidedBy?: string | null; decisionReason?: string | null } = {},
  ): Promise<AgentPlan | null> {
    const r = await this.pool.query(
      `UPDATE agent_plans
          SET status = $2,
              decided_by = COALESCE($3, decided_by),
              decided_at = CASE WHEN $2 IN ('approved','approved_once','autonomous','rejected','blocked','cancelled')
                                THEN now() ELSE decided_at END,
              decision_reason = COALESCE($4, decision_reason)
        WHERE id = $1 AND ($2 NOT IN ('executing','rejected') OR status='proposed') RETURNING *`,
      [id, status, opts.decidedBy ?? null, opts.decisionReason ?? null],
    );
    return r.rows[0] ? mapPlan(r.rows[0]) : null;
  }

  async get(id: string): Promise<AgentPlan | null> {
    const r = await this.pool.query(`SELECT * FROM agent_plans WHERE id = $1`, [id]);
    return r.rows[0] ? mapPlan(r.rows[0]) : null;
  }

  async listForUser(userId: string, status?: PlanStatus, limit = 100): Promise<AgentPlan[]> {
    if (!status) {
      const r = await this.pool.query(
        `SELECT * FROM agent_plans WHERE user_id = $1
           ORDER BY created_at DESC LIMIT $2`,
        [userId, limit],
      );
      return r.rows.map(mapPlan);
    }
    // "executed" is the user-facing "what has Verakion done" filter. Both the
    // manual-approval path (status='executed') and the operator-mode
    // auto-execution path (status='autonomous') represent a completed action,
    // so the executed filter returns both. The status column still
    // distinguishes them for badging (decision_reason carries the "auto-approved"
    // marker). Any other status filters exactly.
    const statuses: PlanStatus[] = status === "executed" ? ["executed", "autonomous"] : [status];
    const r = await this.pool.query(
      `SELECT * FROM agent_plans WHERE user_id = $1 AND status = ANY($2::text[])
         ORDER BY created_at DESC LIMIT $3`,
      [userId, statuses, limit],
    );
    return r.rows.map(mapPlan);
  }

  async listForThread(threadId: string): Promise<AgentPlan[]> {
    const r = await this.pool.query(
      `SELECT * FROM agent_plans WHERE thread_id = $1 ORDER BY created_at ASC`,
      [threadId],
    );
    return r.rows.map(mapPlan);
  }
}

export interface AgentExecution {
  id: string;
  planId: string;
  status: "executed" | "failed" | "rolled_back";
  result: Record<string, unknown>;
  error: string | null;
  durationMs: number | null;
  attempt: number;
  executedAt: string;
}

function mapExec(r: Record<string, unknown>): AgentExecution {
  return {
    id: r.id as string,
    planId: r.plan_id as string,
    status: r.status as AgentExecution["status"],
    result: (r.result as Record<string, unknown>) ?? {},
    error: (r.error as string | null) ?? null,
    durationMs: (r.duration_ms as number | null) ?? null,
    attempt: r.attempt as number,
    executedAt: (r.executed_at as Date).toISOString(),
  };
}

export class AgentExecutionRepository {
  constructor(private pool: Pool) {}

  async record(e: Omit<AgentExecution, "id" | "executedAt">): Promise<AgentExecution> {
    const r = await this.pool.query(
      `INSERT INTO agent_executions (plan_id, status, result, error, duration_ms, attempt)
       VALUES ($1,$2,$3::jsonb,$4,$5,$6)
       RETURNING *`,
      [
        e.planId,
        e.status,
        JSON.stringify(e.result ?? {}),
        e.error ?? null,
        e.durationMs ?? null,
        e.attempt ?? 1,
      ],
    );
    return mapExec(r.rows[0]);
  }

  async listForPlan(planId: string): Promise<AgentExecution[]> {
    const r = await this.pool.query(
      `SELECT * FROM agent_executions WHERE plan_id = $1 ORDER BY executed_at DESC`,
      [planId],
    );
    return r.rows.map(mapExec);
  }
}

// ----- execution trace -----

/**
 * One persisted step of an orchestrator run. The expandable execution-log UI
 * re-opens these for any past assistant message via its run_id. `kind` mirrors
 * the meaningful subset of the AgentEvent union; `detail` carries the
 * structured payload (arguments / links / full result) for the expanded view.
 */
export type TraceKind =
  | "orchestrator_thinking"
  | "delegate"
  | "subagent_thinking"
  | "tool_invoke"
  | "tool_result"
  | "execution_result"
  | "final"
  | "error";

export interface ExecutionTraceStep {
  id: string;
  runId: string;
  threadId: string;
  messageId: string | null;
  userId: string;
  seq: number;
  kind: TraceKind;
  subagent: string | null;
  toolName: string | null;
  summary: string | null;
  detail: Record<string, unknown>;
  startedAt: string | null;
  durationMs: number | null;
  createdAt: string;
}

export interface NewTraceStep {
  runId: string;
  threadId: string;
  userId: string;
  seq: number;
  kind: TraceKind;
  subagent?: string | null;
  toolName?: string | null;
  summary?: string | null;
  detail?: Record<string, unknown>;
  startedAt?: string | null;
  durationMs?: number | null;
}

function mapTrace(r: Record<string, unknown>): ExecutionTraceStep {
  return {
    id: r.id as string,
    runId: r.run_id as string,
    threadId: r.thread_id as string,
    messageId: (r.message_id as string | null) ?? null,
    userId: r.user_id as string,
    seq: Number(r.seq),
    kind: r.kind as TraceKind,
    subagent: (r.subagent as string | null) ?? null,
    toolName: (r.tool_name as string | null) ?? null,
    summary: (r.summary as string | null) ?? null,
    detail: (r.detail as Record<string, unknown>) ?? {},
    startedAt: (r.started_at as Date | null)?.toISOString() ?? null,
    durationMs: (r.duration_ms as number | null) ?? null,
    createdAt: (r.created_at as Date).toISOString(),
  };
}

export class ExecutionTraceRepository {
  constructor(private pool: Pool) {}

  /**
   * Persist a single step. Best-effort by the caller: a failed trace write
   * must never break the live SSE stream, so callers wrap this in a catch.
   */
  async insert(step: NewTraceStep): Promise<ExecutionTraceStep> {
    const r = await this.pool.query(
      `INSERT INTO execution_trace_steps
         (run_id, thread_id, user_id, seq, kind, subagent, tool_name, summary, detail, started_at, duration_ms)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11)
       RETURNING *`,
      [
        step.runId,
        step.threadId,
        step.userId,
        step.seq,
        step.kind,
        step.subagent ?? null,
        step.toolName ?? null,
        step.summary ?? null,
        JSON.stringify(step.detail ?? {}),
        step.startedAt ?? null,
        step.durationMs ?? null,
      ],
    );
    return mapTrace(r.rows[0]);
  }

  /** Attach the resolved assistant message_id to every step of a run. */
  async attachMessage(runId: string, messageId: string): Promise<void> {
    await this.pool.query(
      `UPDATE execution_trace_steps SET message_id = $2 WHERE run_id = $1`,
      [runId, messageId],
    );
  }

  /** Ordered steps for a run (the canonical execution-log view). */
  async listForRun(runId: string): Promise<ExecutionTraceStep[]> {
    const r = await this.pool.query(
      `SELECT * FROM execution_trace_steps WHERE run_id = $1 ORDER BY seq ASC`,
      [runId],
    );
    return r.rows.map(mapTrace);
  }

  /**
   * Ordered steps for the run that produced a given assistant message. Scoped
   * to the owning user so a CSM cannot read another user's trace by id.
   */
  async listForMessage(messageId: string, userId: string): Promise<ExecutionTraceStep[]> {
    const r = await this.pool.query(
      `SELECT * FROM execution_trace_steps
         WHERE message_id = $1 AND user_id = $2
         ORDER BY seq ASC`,
      [messageId, userId],
    );
    return r.rows.map(mapTrace);
  }
}

// ----- autopilot settings -----

/**
 * Per-user unattended-execution configuration. Safe-by-default OFF: a fresh
 * user has enabled=false and an empty allowed_kinds allow-list, so even an
 * enabled account permits nothing until a kind is explicitly opted in.
 */
export interface AutopilotSettings {
  userId: string;
  enabled: boolean;
  allowedKinds: string[];
  dailyActionCap: number;
  requireReviewAboveMrr: number;
  updatedAt: string | null;
}

export const DEFAULT_AUTOPILOT_SETTINGS: Omit<AutopilotSettings, "userId" | "updatedAt"> = {
  enabled: false,
  allowedKinds: [],
  dailyActionCap: 10,
  requireReviewAboveMrr: 50000,
};

function mapAutopilot(r: Record<string, unknown>): AutopilotSettings {
  return {
    userId: r.user_id as string,
    enabled: Boolean(r.enabled),
    allowedKinds: (r.allowed_kinds as string[]) ?? [],
    dailyActionCap: Number(r.daily_action_cap),
    requireReviewAboveMrr: Number(r.require_review_above_mrr),
    updatedAt: (r.updated_at as Date | null)?.toISOString() ?? null,
  };
}

export class AutopilotSettingsRepository {
  constructor(private pool: Pool) {}

  /** Returns the stored settings or the safe defaults when none exist. */
  async get(userId: string): Promise<AutopilotSettings> {
    const r = await this.pool.query(
      `SELECT * FROM autopilot_settings WHERE user_id = $1`,
      [userId],
    );
    if (!r.rows[0]) return { userId, ...DEFAULT_AUTOPILOT_SETTINGS, updatedAt: null };
    return mapAutopilot(r.rows[0]);
  }

  async upsert(
    userId: string,
    s: Partial<Omit<AutopilotSettings, "userId" | "updatedAt">>,
  ): Promise<AutopilotSettings> {
    const r = await this.pool.query(
      // allowed_kinds is a text[] column. $3 has no static type and '{}' is an
      // untyped text literal, so COALESCE($3,'{}') resolves to `text` and
      // Postgres rejects assigning it to text[] (SQLSTATE 42804). Casting both
      // the bound param and the literal to text[] pins the expression type in
      // BOTH the VALUES and the DO UPDATE clauses.
      `INSERT INTO autopilot_settings
         (user_id, enabled, allowed_kinds, daily_action_cap, require_review_above_mrr)
       VALUES ($1, COALESCE($2,false), COALESCE($3::text[],'{}'::text[]), COALESCE($4,10), COALESCE($5,50000))
       ON CONFLICT (user_id) DO UPDATE SET
         enabled = COALESCE($2, autopilot_settings.enabled),
         allowed_kinds = COALESCE($3::text[], autopilot_settings.allowed_kinds),
         daily_action_cap = COALESCE($4, autopilot_settings.daily_action_cap),
         require_review_above_mrr = COALESCE($5, autopilot_settings.require_review_above_mrr),
         updated_at = now()
       RETURNING *`,
      [
        userId,
        s.enabled ?? null,
        s.allowedKinds ?? null,
        s.dailyActionCap ?? null,
        s.requireReviewAboveMrr ?? null,
      ],
    );
    return mapAutopilot(r.rows[0]);
  }
}
