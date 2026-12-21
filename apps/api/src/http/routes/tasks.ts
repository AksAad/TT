import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Errors } from "@verakis/core";
import type { Container } from "../../container";
import { requireRole } from "../auth";

const prioritySchema = z.enum(["low", "medium", "high", "critical"]);
const statusSchema = z.enum(["open", "in_progress", "done", "canceled"]);

export function registerTaskRoutes(app: FastifyInstance, c: Container): void {
  app.get("/api/v1/tasks", async (req) => {
    const q = z.object({ accountId: z.string().uuid().optional(), status: statusSchema.optional() }).parse(req.query);
    return { items: await c.repos.tasks.list(q) };
  });

  app.post("/api/v1/tasks", { preHandler: requireRole("cs_manager") }, async (req, reply) => {
    const body = z
      .object({
        accountId: z.string().uuid(),
        title: z.string().trim().min(1).max(250),
        description: z.string().default(""),
        priority: prioritySchema.default("medium"),
        dueDate: z.string().date(),
        suggestedOwner: z.string().nullable().optional(),
      })
      .parse(req.body);
    if (!(await c.repos.accounts.get(body.accountId))) throw Errors.notFound("Account", body.accountId);
    const task = await c.services.tasks.create(body);
    await c.audit.record({
      actorType: "user",
      actorId: req.user!.id,
      action: "task.created",
      trigger: "manual",
      accountId: body.accountId,
      inputs: { title: body.title, priority: body.priority, dueDate: body.dueDate },
      outputs: { taskId: task.id },
      approvalDecision: "not_required",
      outcome: "success",
    });
    reply.code(201);
    return task;
  });

  app.patch("/api/v1/tasks/:id", { preHandler: requireRole("cs_manager") }, async (req) => {
    const { id } = z.object({ id:z.string().uuid() }).parse(req.params);
    const body = z
      .object({
        title: z.string().trim().min(1).max(250).optional(),
        description: z.string().optional(),
        priority: prioritySchema.optional(),
        status: statusSchema.optional(),
        dueDate: z.string().date().optional(),
        suggestedOwner: z.string().nullable().optional(),
      })
      .parse(req.body);
    const updated = await c.repos.tasks.update(id, body as Parameters<typeof c.repos.tasks.update>[1]);
    if (!updated) throw Errors.notFound("Task", id);
    await c.audit.record({
      actorType:"user", actorId:req.user!.id, action:"task.updated", trigger:"manual",
      accountId:updated.accountId, inputs:{taskId:id, fields:Object.keys(body)},
      outputs:{status:updated.status}, approvalDecision:"not_required", outcome:"success",
    });
    return updated;
  });

  app.delete("/api/v1/tasks/:id", { preHandler: requireRole("cs_manager") }, async (req, reply) => {
    const { id } = z.object({ id:z.string().uuid() }).parse(req.params);
    const task = await c.repos.tasks.get(id);
    if (!task) throw Errors.notFound("Task", id);
    if ("workflowId" in task && task.workflowId)
      throw Errors.validation("Cancel a workflow task to preserve its run history.");
    await c.repos.tasks.delete(id);
    await c.audit.record({
      actorType: "user",
      actorId: req.user!.id,
      action: "task.deleted",
      trigger: "manual",
      accountId: task.accountId,
      inputs: { taskId: id },
      outputs: {},
      approvalDecision: "not_required",
      outcome: "success",
    });
    reply.code(204);
  });
}
