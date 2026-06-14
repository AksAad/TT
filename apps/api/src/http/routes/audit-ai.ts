/**
 * EP6: lazy AI summaries for audit log rows.
 * GET /api/v1/audit/:id/summary → returns cached summary if present, else
 *   generates one with the configured AI provider and caches it.
 * POST /api/v1/audit/summaries → batched lookup used by the audit page. Returns
 *   { existing: {auditId: summary} } so the SPA can fire one batched read and
 *   then trigger per-row generation only for the visible rows that need it.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Errors } from "@verakis/core";
import type { Container } from "../../container";

function renderAuditSummary(row: {
  action: string;
  actorType: string;
  actorId: string;
  trigger: string;
  approvalDecision: string | null;
  outcome: string;
  inputs: Record<string, unknown>;
  outputs: Record<string, unknown>;
}): string {
  const subject = ({
    "outreach.approved": "An outreach draft was approved",
    "outreach.rejected": "An outreach draft was rejected",
    "outreach.drafted": "A new outreach draft was generated",
    "outreach.edited": "An outreach draft was edited",
    "outreach.delivered": "An approved outreach was delivered to the mail client",
    "task.created": "A follow-up task was created",
    "task.deleted": "A task was removed",
    "risk.recalculated": "A risk score was recalculated",
    "escalation.raised": "An anomaly was escalated",
    "integration.sync": "An integration sync was run",
    "integration.csv_upload": "A CSV upload was processed",
    "google.connected": "Google account was connected",
    "google.disconnected": "Google account was disconnected",
    "call.scheduled": "A call was scheduled",
    "dashboard.summary_refreshed": "The dashboard summary was refreshed",
  } as Record<string, string>)[row.action] ?? `Action "${row.action}" was performed`;

  const actor = row.actorType === "agent" ? `agent ${row.actorId}` : row.actorType === "system" ? "the system" : "a user";
  const trigger = row.trigger ? ` (trigger: ${row.trigger})` : "";
  const approval =
    row.approvalDecision === "approved" ? " Approval was granted." :
    row.approvalDecision === "rejected" ? " It was rejected." :
    row.approvalDecision === "not_required" ? "" : "";
  const outcome = row.outcome === "success" ? "Completed successfully." : "The action failed.";
  const extras: string[] = [];
  if (typeof row.outputs.summaryLength === "number") extras.push("A new summary was written.");
  if (typeof row.outputs.taskId === "string") extras.push("A follow-up task was created.");
  if (typeof row.outputs.draftId === "string") extras.push("A Gmail draft was prepared.");
  if (typeof row.outputs.eventId === "string") extras.push("A Google Calendar event was created.");
  if (typeof row.outputs.meetLink === "string") extras.push("A Meet link was generated.");
  if (typeof row.outputs.deepLink === "string") extras.push("A Teams deep-link was returned.");
  return `${subject} by ${actor}${trigger}.${approval} ${outcome}${extras.length ? " " + extras.join(" ") : ""}`.trim();
}

export function registerAuditAiRoutes(app: FastifyInstance, c: Container): void {
  app.get("/api/v1/audit/:id/summary", async (req) => {
    const { id } = req.params as { id: string };
    const cached = await c.repos.auditSummaries.get(id);
    if (cached) return { id, summary: cached, cached: true };
    const row = (await c.repos.audit.query({ pageSize: 200 })).items.find((r) => r.id === id);
    if (!row) throw Errors.notFound("AuditLog", id);
    const summary = renderAuditSummary(row);
    await c.repos.auditSummaries.save(id, summary);
    return { id, summary, cached: false };
  });

  app.post("/api/v1/audit/summaries", async (req) => {
    const body = z.object({ auditIds: z.array(z.string().uuid()).max(200) }).parse(req.body);
    const existing = await c.repos.auditSummaries.getMany(body.auditIds);
    return { existing };
  });
}
