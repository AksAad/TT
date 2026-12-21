import { registerInsights } from "./insights";
import { registerWorkflows } from "./workflows";
/**
 * Verakion HTTP surface.
 *
 *   GET    /api/v1/verakion/landing                       greeting + counts + pending plans + threads
 *   GET    /api/v1/verakion/threads                       conversation list
 *   POST   /api/v1/verakion/threads                       create thread
 *   POST   /api/v1/verakion/threads/:id/archive
 *   GET    /api/v1/verakion/threads/:id/messages
 *   POST   /api/v1/verakion/stream                       authenticated chat stream
 *   GET    /api/v1/verakion/plans                         pending plans (optionally filtered)
 *   POST   /api/v1/verakion/plans/:id/approve
 *   POST   /api/v1/verakion/plans/:id/reject
 *   GET    /api/v1/verakion/memory                        list typed memories
 *   POST   /api/v1/verakion/memory                        upsert a memory
 *   DELETE /api/v1/verakion/memory                        delete (?kind&key)
 *   GET    /api/v1/verakion/tools                         registered tool catalogue
 *   GET    /api/v1/verakion/messages/:messageId/trace     execution trace for a message
 *   GET    /api/v1/verakion/activity                      autonomous operator activity feed
 *   GET    /api/v1/verakion/autopilot                     autopilot settings (defaults if none)
 *   PUT    /api/v1/verakion/autopilot                     update autopilot settings (cs_manager+)
 *
 * Note: The legacy `POST /api/v1/verakion/chat` regex-routed endpoint was
 * removed — the SSE stream at `POST /api/v1/verakion/stream` is the single
 * chat surface.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Errors } from "@verakis/core";
import type { Container } from "../../container";
import { requireRole } from "../auth";
import { buildLlmProvider } from "../../llm";
import { listTools } from "../../agents/verakion-tools";

export function registerVerakionRoutes(app: FastifyInstance, c: Container): void {
  registerWorkflows(app, c);
  registerInsights(app, c);
  // ----- landing -----
  app.get("/api/v1/verakion/landing", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    return { ...await c.verakion.landingSnapshot(req.user.id), localMode: !buildLlmProvider(c.config).available() };
  });

  // ----- tool catalogue -----
  app.get("/api/v1/verakion/tools", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    return { items: listTools() };
  });

  // ----- threads -----
  app.get("/api/v1/verakion/threads", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    return { items: await c.repos.chatThreads.list(req.user.id) };
  });

  app.post("/api/v1/verakion/threads", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    const body = z
      .object({ title: z.string().min(1).max(200).default("New conversation") })
      .parse(req.body ?? {});
    return c.repos.chatThreads.create(req.user.id, body.title);
  });

  app.post("/api/v1/verakion/threads/:id/archive", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    const { id } = req.params as { id: string };
    const ok = await c.repos.chatThreads.archive(req.user.id, id);
    if (!ok) throw Errors.notFound("Thread", id);
    return { ok: true };
  });

  // ----- messages -----
  app.get("/api/v1/verakion/threads/:id/messages", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    const { id } = req.params as { id: string };
    const thread = await c.repos.chatThreads.get(req.user.id, id);
    if (!thread) throw Errors.notFound("Thread", id);
    const messages = await c.repos.chatMessages.listForThread(id);
    const plans = await c.repos.agentPlans.listForThread(id);
    const plansById = new Map(plans.map((p) => [p.id, p]));
    return {
      thread,
      items: messages.map((m) => ({ ...m, plan: m.planId ? plansById.get(m.planId) ?? null : null })),
    };
  });

  // POST /threads/:id/messages was removed alongside the legacy POST /chat:
  // both routed through the regex-based VerakionService.chat() helper which
  // is gone. The SSE stream at POST /api/v1/verakion/stream is the only chat
  // surface; the SPA already uses it.

  // ----- plans -----
  app.get("/api/v1/verakion/plans", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    const status = (req.query as { status?: string }).status as
      | "proposed"
      | "executed"
      | "failed"
      | "rejected"
      | undefined;
    return { items: await c.repos.agentPlans.listForUser(req.user.id, status) };
  });

  app.post(
    "/api/v1/verakion/plans/:id/approve",
    { preHandler: requireRole("cs_manager") },
    async (req) => {
      if (!req.user) throw Errors.unauthorized();
      const { id } = req.params as { id: string };
      const body = z.object({ note: z.string().max(2000).optional() }).parse(req.body ?? {});
      return c.verakion.approvePlan(req.user.id, id, body.note);
    },
  );

  app.post(
    "/api/v1/verakion/plans/:id/reject",
    { preHandler: requireRole("cs_manager") },
    async (req) => {
      if (!req.user) throw Errors.unauthorized();
      const { id } = req.params as { id: string };
      const body = z.object({ reason: z.string().min(1).max(2000) }).parse(req.body);
      return c.verakion.rejectPlan(req.user.id, id, body.reason);
    },
  );

  // ----- memory -----
  app.get("/api/v1/verakion/memory", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    const kind = (req.query as { kind?: string }).kind as
      | "preference"
      | "fact"
      | "workflow"
      | "approval"
      | undefined;
    return { items: await c.repos.agentMemory.list(req.user.id, kind) };
  });

  app.post("/api/v1/verakion/memory", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    const body = z
      .object({
        kind: z.enum(["preference", "fact", "workflow"]),
        key: z.string().trim().min(1).max(200),
        value: z.union([z.string().trim().min(1).max(2000),z.number(),z.boolean(),z.record(z.unknown()),z.array(z.unknown())]),
        expiresAt: z.string().datetime().optional(),
      })
      .parse(req.body);
    return c.repos.agentMemory.upsert(req.user.id, body.kind, body.key, body.value, {
      expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
    });
  });

  app.delete("/api/v1/verakion/memory", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    const q = z
      .object({ kind: z.enum(["preference", "fact", "workflow"]), key: z.string().min(1) })
      .parse(req.query);
    const ok = await c.repos.agentMemory.delete(req.user.id, q.kind, q.key);
    if (!ok) throw Errors.notFound("Memory", `${q.kind}:${q.key}`);
    return { ok: true };
  });

  // ----- execution trace (expandable per-message execution log) -----
  // Returns the ordered steps that produced a given assistant message. Scoped
  // to the owning user so a CSM cannot read another user's trace by message id.
  app.get("/api/v1/verakion/messages/:messageId/trace", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    const { messageId } = req.params as { messageId: string };
    const steps = await c.repos.executionTrace.listForMessage(messageId, req.user.id);
    return { messageId, items: steps };
  });

  // ----- activity feed (actions Verakion completed autonomously) -----
  app.get("/api/v1/verakion/activity", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    const q = z
      .object({ limit: z.coerce.number().int().min(1).max(200).default(50) })
      .parse(req.query ?? {});
    const items = await loadActivityFeed(c, req.user.id, q.limit);
    return { items };
  });

  // ----- autopilot settings -----
  app.get("/api/v1/verakion/autopilot", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    return c.repos.autopilotSettings.get(req.user.id);
  });

  app.put(
    "/api/v1/verakion/autopilot",
    { preHandler: requireRole("cs_manager") },
    async (req) => {
      if (!req.user) throw Errors.unauthorized();
      const body = z
        .object({
          enabled: z.boolean().optional(),
          allowedKinds: z.array(z.enum(["outreach", "call", "task"])).optional(),
          dailyActionCap: z.number().int().min(0).max(1000).optional(),
          requireReviewAboveMrr: z.number().min(0).optional(),
        })
        .parse(req.body ?? {});
      return c.repos.autopilotSettings.upsert(req.user.id, body);
    },
  );
}

// ---------------------------------------------------------------------------
// Activity feed loader.
//
// Reverse-chron union of operator actions:
//   - agent_executions (status=executed) joined to agent_plans for tool_name +
//     account, and to accounts for the display name. This captures the
//     auto-execution + approval paths (autonomous + approved plans alike).
//   - audit_logs verbs the non-orchestrator surfaces write
//     (outreach.delivered, call.scheduled). verakion.plan.* audit rows duplicate
//     the agent_executions branch and are intentionally excluded to avoid
//     double counting.
//
// Account names are joined in the same query — no N+1.
// ---------------------------------------------------------------------------
interface ActivityItem {
  id: string;
  at: string;
  kind: "outreach" | "call" | "task" | "other";
  title: string;
  accountId: string | null;
  accountName: string | null;
  links: Record<string, string | null>;
  autonomous: boolean;
}

async function loadActivityFeed(c: Container, userId: string, limit: number): Promise<ActivityItem[]> {
  const out: ActivityItem[] = [];

  const execRows = await c.pool.query(
    `SELECT e.id AS exec_id, e.executed_at, e.result, p.tool_name, p.status AS plan_status,
            a.id AS account_id, a.name AS account_name
       FROM agent_executions e
       JOIN agent_plans p ON p.id = e.plan_id
       LEFT JOIN accounts a ON a.id = (p.arguments->>'accountId')::uuid
      WHERE p.user_id = $1 AND e.status = 'executed'
      ORDER BY e.executed_at DESC
      LIMIT $2`,
    [userId, limit],
  );
  for (const r of execRows.rows) {
    const toolName = r.tool_name as string;
    const accountId = (r.account_id as string | null) ?? null;
    const accountName = (r.account_name as string | null) ?? null;
    const result = (r.result as Record<string, unknown>) ?? {};
    const resultLinks = (result.links as Record<string, string | null> | undefined) ?? {};
    out.push({
      id: `exec:${r.exec_id as string}`,
      at: (r.executed_at as Date).toISOString(),
      kind: activityKind(toolName),
      title: result.provider === "teams_deeplink" ? "Prepared a Teams meeting link" : activityTitle(toolName, accountName),
      accountId,
      accountName,
      links: {
        ...resultLinks,
        account: accountId ? `/accounts/${accountId}` : null,
      },
      // 'autonomous' plan status = auto-executed without an Approve click.
      autonomous: (r.plan_status as string) === "autonomous",
    });
  }

  const auditRows = await c.pool.query(
    `SELECT al.id AS audit_id, al.timestamp, al.action, al.account_id, a.name AS account_name
       FROM audit_logs al
       LEFT JOIN accounts a ON a.id = al.account_id
      WHERE al.outcome = 'success'
        AND (al.action = 'outreach.delivered' OR al.action LIKE 'call.%')
      ORDER BY al.timestamp DESC
      LIMIT $1`,
    [limit],
  );
  for (const r of auditRows.rows) {
    const action = r.action as string;
    const accountId = (r.account_id as string | null) ?? null;
    out.push({
      id: `audit:${r.audit_id as string}`,
      at: (r.timestamp as Date).toISOString(),
      kind: auditKind(action),
      title: auditTitle(action, (r.account_name as string | null) ?? null),
      accountId,
      accountName: (r.account_name as string | null) ?? null,
      links: { account: accountId ? `/accounts/${accountId}` : null },
      autonomous: false,
    });
  }

  out.sort((a, b) => (a.at < b.at ? 1 : -1));
  return out.slice(0, limit);
}

function activityKind(toolName: string): ActivityItem["kind"] {
  if (toolName === "generate_outreach") return "outreach";
  if (toolName === "schedule_call") return "call";
  if (toolName === "create_task") return "task";
  return "other";
}

function activityTitle(toolName: string, accountName: string | null): string {
  const who = accountName ? ` for ${accountName}` : "";
  switch (toolName) {
    case "generate_outreach":
      return `Drafted outreach${who}`;
    case "schedule_call":
      return `Scheduled a call${who}`;
    case "create_task":
      return `Created a follow-up task${who}`;
    default:
      return `Ran ${toolName}${who}`;
  }
}

function auditKind(action: string): ActivityItem["kind"] {
  if (action.includes("outreach")) return "outreach";
  if (action.startsWith("call.")) return "call";
  return "other";
}

function auditTitle(action: string, accountName: string | null): string {
  const who = accountName ? ` for ${accountName}` : "";
  if (action === "outreach.delivered") return `Delivered outreach${who}`;
  if (action.startsWith("call.")) return `Scheduled a call${who}`;
  return `${action}${who}`;
}
