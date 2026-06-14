import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createEvent, Errors, EventTypes } from "@verakis/core";
import type { Container } from "../../container";
import { requireRole } from "../auth";

export function registerOutreachRoutes(app: FastifyInstance, c: Container): void {
  app.get("/api/v1/accounts/:id/outreach", async (req) => {
    const { id } = req.params as { id: string };
    if (!(await c.repos.accounts.get(id))) throw Errors.notFound("Account", id);
    const [latest, history] = await Promise.all([c.repos.outreach.latest(id), c.repos.outreach.history(id)]);
    return { latest, history };
  });

  app.post("/api/v1/accounts/:id/outreach/generate", { preHandler: requireRole("cs_manager") }, async (req) => {
    const { id } = req.params as { id: string };
    const score = await c.repos.scores.latest(id);
    if (!score) throw Errors.validation("Account has no risk score yet", { accountId: id });
    return c.services.outreach.generateDraft(id, score.id);
  });

  app.patch("/api/v1/outreach/:id", { preHandler: requireRole("cs_manager") }, async (req) => {
    const { id } = req.params as { id: string };
    const body = z.object({ subject: z.string().min(1).optional(), body: z.string().min(1).optional() }).parse(req.body);
    const existing = await c.repos.outreach.get(id);
    if (!existing) throw Errors.notFound("OutreachDraft", id);
    if (!["draft", "edited"].includes(existing.status)) {
      throw Errors.validation(`Outreach in status "${existing.status}" can no longer be edited`, { id });
    }
    const updated = await c.repos.outreach.updateContent(id, body);
    await c.audit.record({
      actorType: "user",
      actorId: req.user!.id,
      action: "outreach.edited",
      trigger: "manual",
      accountId: existing.accountId,
      inputs: body,
      outputs: { outreachId: id },
      approvalDecision: "not_required",
      outcome: "success",
    });
    return updated;
  });

  /**
   * Human-in-the-loop checkpoint (R4/R5): approval is required before any
   * send, and an approved outreach automatically creates the follow-up task.
   * The platform itself never sends — sending remains an external, human action.
   */
  app.post("/api/v1/accounts/:id/outreach/approve", { preHandler: requireRole("cs_manager") }, async (req) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        outreachId: z.string().uuid(),
        decision: z.enum(["approved", "rejected"]),
        note: z.string().optional(),
      })
      .parse(req.body);

    const existing = await c.repos.outreach.get(body.outreachId);
    if (!existing || existing.accountId !== id) throw Errors.notFound("OutreachDraft", body.outreachId);
    if (!["draft", "edited"].includes(existing.status)) {
      throw Errors.validation(`Outreach already ${existing.status}`, { id: body.outreachId });
    }

    const decided = await c.repos.outreach.decide(body.outreachId, body.decision, req.user!.id);
    if (!decided) throw Errors.validation("Outreach could not be updated", { id: body.outreachId });

    let taskId: string | null = null;
    if (body.decision === "approved") {
      const due = new Date();
      due.setDate(due.getDate() + 3);
      const account = await c.repos.accounts.get(id);
      const task = await c.services.tasks.create({
        accountId: id,
        outreachId: decided.id,
        title: `Follow up on outreach: ${decided.subject}`,
        description: `Outreach approved by ${req.user!.name}. Send the approved message and record the customer's response.${body.note ? `\nNote: ${body.note}` : ""}`,
        priority: "high",
        dueDate: due.toISOString().slice(0, 10),
        suggestedOwner: account?.ownerUserId ?? null,
      });
      taskId = task.id;
    }

    await c.events.publish(
      createEvent(body.decision === "approved" ? EventTypes.OutreachApproved : EventTypes.OutreachRejected, {
        accountId: id,
        outreachId: decided.id,
        userId: req.user!.id,
      })
    );
    await c.audit.record({
      actorType: "user",
      actorId: req.user!.id,
      action: `outreach.${body.decision}`,
      trigger: "manual",
      accountId: id,
      inputs: { outreachId: body.outreachId, note: body.note ?? null },
      outputs: { taskId },
      approvalDecision: body.decision,
      outcome: "success",
    });
    return decided;
  });
}
