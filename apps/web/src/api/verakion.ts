// API client surface for Verakion endpoints.
// Kept separate from the main client.ts so it can ship its own response types
// without bloating the central client module.

import { API_BASE, getToken, workspaceHeaders } from "./client";

export type ChatRole = "user" | "assistant" | "system" | "tool";

export interface ChatMessage {
  id: string;
  threadId: string;
  role: ChatRole;
  content: string;
  toolCalls: Array<{ toolName: string; arguments: Record<string, unknown>; planId?: string | null }>;
  planId: string | null;
  createdAt: string;
  plan?: AgentPlan | null;
}

export interface ChatThread {
  id: string;
  userId: string;
  title: string;
  /**
   * Optional one-line summary used in the conversation sidebar. The backend
   * may emit this lazily; treat as best-effort metadata only.
   */
  summary?: string | null;
  pinned: boolean;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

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

export interface LandingSnapshot {
  localMode: boolean;
  timeOfDay: string;
  suggestions: Array<{ label: string; prompt: string }>;
  greeting: string;
  counts: {
    atRiskAccounts: number;
    mrrAtRisk: number;
    pendingOutreach: number;
    pendingCalls: number;
    pendingEscalations: number;
  };
  pendingPlans: AgentPlan[];
  threads: Array<{ id: string; title: string; updatedAt: string }>;
}

export interface VerakionMemory {
  id: string;
  userId: string;
  kind: "preference" | "fact" | "workflow" | "approval";
  key: string;
  value: unknown;
  expiresAt: string | null;
  sourceThreadId: string | null;
  createdAt: string;
  updatedAt: string;
}

async function request<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    redirect:"error", credentials:"omit",
    method: init.method ?? "GET",
    headers: {
      ...workspaceHeaders(),
      ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
      Authorization: `Bearer ${getToken() ?? ""}`,
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `HTTP ${res.status}`);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

// ---- SSE stream client (Verakion v2 orchestrator) ----------------------

/**
 * The backend is adding `label` + `phase` fields to the streaming events this
 * cycle so the live pipeline can render human-readable step names without the
 * frontend having to reverse-engineer them. Both are optional — when absent we
 * derive a sensible label from the event, so older backends degrade cleanly.
 *
 * `phase` is a stable key identifying which pipeline step the event belongs to
 * (e.g. "reviewing_health", "contacting_calendar", "drafting_outreach"). Events
 * carrying the same `phase` collapse into one stepper step.
 */
export interface StreamMeta {
  /** Human-readable label for this step, e.g. "Reviewing account health". */
  label?: string;
  /** Stable phase key grouping events into a single pipeline step. */
  phase?: string;
}

export type StreamEvent =
  | ({ type: "thread"; id: string; title: string } & StreamMeta)
  | ({ type: "thinking" } & StreamMeta)
  | ({ type: "delegating"; subagent: string; task: string } & StreamMeta)
  | ({ type: "subagent_start"; subagent: string; task: string } & StreamMeta)
  | ({ type: "subagent_thinking"; subagent: string } & StreamMeta)
  | ({ type: "subagent_done"; subagent: string; result: string } & StreamMeta)
  | ({ type: "subagent_content"; subagent: string; text: string } & StreamMeta)
  | ({ type: "tool_invoke"; subagent?: string; toolName: string; arguments: Record<string, unknown> } & StreamMeta)
  | ({ type: "tool_result"; subagent?: string; toolName: string; result: string; planId?: string | null } & StreamMeta)
  | ({
      type: "execution_result";
      subagent?: string;
      toolName: string;
      result: Record<string, unknown>;
      links: Record<string, string>;
    } & StreamMeta)
  | ({ type: "content"; text: string } & StreamMeta)
  | ({ type: "done"; messageId: string; planIds: string[]; tokensIn: number; tokensOut: number; durationMs: number } & StreamMeta)
  | { type: "error"; message: string };

/**
 * A single recorded trace step for a past assistant message, returned by
 * GET /api/v1/verakion/messages/:messageId/trace. The backend adds this
 * endpoint this cycle; the shape mirrors the live SSE events so ExecutionLog
 * can render past and live traces with one code path. All fields are optional
 * to tolerate backend variance.
 */
export interface TraceStep {
  type: string;
  label?: string;
  phase?: string;
  subagent?: string;
  toolName?: string;
  arguments?: Record<string, unknown>;
  result?: unknown;
  links?: Record<string, string>;
  durationMs?: number;
  at?: string;
}

export interface MessageTrace {
  messageId: string;
  steps: TraceStep[];
  durationMs?: number;
}

/** A single entry in the cross-account activity feed (GET /verakion/activity). */
export interface ActivityEntry {
  id: string;
  kind: string;
  title: string;
  description?: string | null;
  accountId?: string | null;
  accountName?: string | null;
  link?: string | null;
  href?: string | null;
  autonomous?: boolean;
  actorType?: string | null;
  createdAt: string;
}

/** Autopilot / autonomy configuration (GET/PUT /verakion/autopilot). */
export interface AutopilotConfig {
  enabled: boolean;
  /** Optional per-action-kind autonomy flags; backend may omit. */
  allowedKinds?: string[];
  updatedAt?: string;
}

export function openVerakionStream(
  threadId: string | null,
  content: string,
  onEvent: (e: StreamEvent) => void,
): { close: () => void } {
  const abort = new AbortController();
  async function read() {
    const response = await fetch(`${API_BASE}/api/v1/verakion/stream`, {
      redirect:"error", credentials:"omit",
      method: "POST", signal: abort.signal,
      headers: { ...workspaceHeaders(), Authorization: `Bearer ${getToken() ?? ""}`, "Content-Type": "application/json" },
      body: JSON.stringify({ content, threadId: threadId ?? "new" }),
    });
    if (!response.ok || !response.body) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.error?.message ?? "Unable to start the conversation.");
    }
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    while (!abort.signal.aborted) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error("The connection closed early. Reopen the conversation to check its status.");
      buffer += chunk.value;
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop()!;
      for (const frame of frames) {
        const type = /^event: (.+)$/m.exec(frame)?.[1];
        const data = /^data: (.+)$/m.exec(frame)?.[1];
        if (!type || !data || type === "run") continue;
        onEvent({ ...JSON.parse(data), type } as StreamEvent);
        if (type === "done" || type === "error") {
          await reader.cancel();
          return;
        }
      }
    }
  }
  void read().catch((err: Error) => {
    if (!abort.signal.aborted) onEvent({ type: "error", message: err.message });
  });
  return { close: () => abort.abort() };
}

export const verakionApi = {
  landing: () => request<LandingSnapshot>("/api/v1/verakion/landing"),
  threads: () => request<{ items: ChatThread[] }>("/api/v1/verakion/threads"),
  createThread: (title?: string) =>
    request<ChatThread>("/api/v1/verakion/threads", { method: "POST", body: { title: title ?? "New conversation" } }),
  archiveThread: (id: string) =>
    request<{ ok: true }>(`/api/v1/verakion/threads/${encodeURIComponent(id)}/archive`, { method: "POST" }),
  threadMessages: (id: string) =>
    request<{ thread: ChatThread; items: ChatMessage[] }>(`/api/v1/verakion/threads/${encodeURIComponent(id)}/messages`),
  // NB: the legacy non-streaming `chat()` helper was removed — the SSE stream
  // (openVerakionStream) is the single chat surface and POST /verakion/chat
  // now 404s.
  plans: (status?: PlanStatus) =>
    request<{ items: AgentPlan[] }>(`/api/v1/verakion/plans${status ? `?status=${status}` : ""}`),
  approvePlan: (id: string, note?: string) =>
    request<{ plan: AgentPlan; result: Record<string, unknown> }>(
      `/api/v1/verakion/plans/${encodeURIComponent(id)}/approve`,
      { method: "POST", body: { note } },
    ),
  rejectPlan: (id: string, reason: string) =>
    request<AgentPlan>(`/api/v1/verakion/plans/${encodeURIComponent(id)}/reject`, {
      method: "POST",
      body: { reason },
    }),
  memory: (kind?: "preference" | "fact" | "workflow" | "approval") =>
    request<{ items: VerakionMemory[] }>(`/api/v1/verakion/memory${kind ? `?kind=${kind}` : ""}`),
  upsertMemory: (kind: "preference" | "fact" | "workflow" | "approval", key: string, value: unknown) =>
    request<VerakionMemory>("/api/v1/verakion/memory", { method: "POST", body: { kind, key, value } }),
  deleteMemory: (kind: string, key: string) =>
    request<{ ok: true }>(
      `/api/v1/verakion/memory?kind=${encodeURIComponent(kind)}&key=${encodeURIComponent(key)}`,
      { method: "DELETE" },
    ),
  tools: () => request<{ items: Array<{ name: string; description: string }> }>("/api/v1/verakion/tools"),
  /**
   * Re-open the recorded execution trace for a past assistant message. Backend
   * adds this endpoint this cycle; callers must tolerate a 404 (older messages
   * or older backend) and degrade gracefully.
   */
  messageTrace: async (messageId: string): Promise<MessageTrace> => {
    const trace = await request<{ items: Array<{
      kind: string; summary: string | null; subagent: string | null; toolName: string | null;
      startedAt: string | null; durationMs: number | null;
      detail: Pick<TraceStep, "arguments" | "phase" | "result" | "links">;
    }> }>(`/api/v1/verakion/messages/${encodeURIComponent(messageId)}/trace`);
    return { messageId, steps: trace.items.map((row) => ({
      ...row.detail, type: row.kind, subagent: row.subagent ?? undefined,
      toolName: row.toolName ?? undefined, at: row.startedAt ?? undefined,
      durationMs: row.durationMs ?? undefined,
      label: row.kind === "tool_invoke" ? row.summary ?? undefined : undefined,
    })) };
  },
  /** Cross-account activity feed, reverse-chronological. */
  activity: async () => {
    const feed = await request<{ items: Array<Omit<ActivityEntry, "createdAt"> & {
      at: string; links: { account?: string };
    }> }>("/api/v1/verakion/activity");
    return { items: feed.items.map(item => ({ ...item, createdAt: item.at, link: item.links.account })) };
  },
  /** Read the current autopilot/autonomy configuration. */
  getAutopilot: () => request<AutopilotConfig>("/api/v1/verakion/autopilot"),
  /** Update autopilot/autonomy configuration. */
  setAutopilot: (patch: Partial<AutopilotConfig>) =>
    request<AutopilotConfig>("/api/v1/verakion/autopilot", { method: "PUT", body: patch }),
};
