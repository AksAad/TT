/**
 * P1 #16: full CRUD for churn definitions.
 * - list / get all (already exposed under /settings; we keep the explicit
 *   /churn-definitions surface so the editor has a clean target)
 * - create / update name+description+active flag
 * - activate (mutually exclusive — only one definition active at a time)
 * - delete (soft delete; the active definition cannot be deleted)
 *
 * The `rule` field is a controlled vocabulary because the scoring engine maps
 * it to evaluator logic — adding a new rule string here without a matching
 * evaluator in @verakis/scoring would silently no-op. We surface the allowed
 * set so the UI can offer them as a select.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Errors } from "@verakis/core";
import type { Container } from "../../container";
import { requireRole } from "../auth";

const RULES = ["renewal_not_executed", "subscription_canceled", "mrr_reduction_50", "inactive_90d"] as const;

const upsertSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().min(1).max(500),
  rule: z.enum(RULES),
  active: z.boolean().default(false),
});

export function registerChurnDefinitionRoutes(app: FastifyInstance, c: Container): void {
  app.get("/api/v1/churn-definitions", async () => {
    return { items: await c.repos.settings.listChurnDefinitions(), allowedRules: RULES };
  });

  app.post("/api/v1/churn-definitions", { preHandler: requireRole("admin") }, async (req, reply) => {
    const body = upsertSchema.parse(req.body);
    const id = `cd-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4).toString(36)}`;
    await c.repos.settings.upsertChurnDefinition({ id, ...body });
    if (body.active) await c.repos.settings.setActiveChurnDefinition(id);
    await c.audit.record({
      actorType: "user", actorId: req.user!.id, action: "churn_definition.created",
      trigger: "manual", accountId: null, inputs: { name: body.name, rule: body.rule, active: body.active },
      outputs: { id }, approvalDecision: "not_required", outcome: "success",
    });
    reply.code(201);
    return (await c.repos.settings.getChurnDefinition(id))!;
  });

  app.patch("/api/v1/churn-definitions/:id", { preHandler: requireRole("admin") }, async (req) => {
    const { id } = req.params as { id: string };
    const existing = await c.repos.settings.getChurnDefinition(id);
    if (!existing) throw Errors.notFound("ChurnDefinition", id);
    const body = upsertSchema.partial().parse(req.body);
    const next = {
      id,
      name: body.name ?? existing.name,
      description: body.description ?? existing.description,
      rule: body.rule ?? existing.rule,
      active: body.active ?? existing.active,
    };
    await c.repos.settings.upsertChurnDefinition(next);
    if (next.active && !existing.active) await c.repos.settings.setActiveChurnDefinition(id);
    await c.audit.record({
      actorType: "user", actorId: req.user!.id, action: "churn_definition.updated",
      trigger: "manual", accountId: null, inputs: { id, changes: body }, outputs: {},
      approvalDecision: "not_required", outcome: "success",
    });
    return (await c.repos.settings.getChurnDefinition(id))!;
  });

  app.post("/api/v1/churn-definitions/:id/activate", { preHandler: requireRole("admin") }, async (req) => {
    const { id } = req.params as { id: string };
    const existing = await c.repos.settings.getChurnDefinition(id);
    if (!existing) throw Errors.notFound("ChurnDefinition", id);
    await c.repos.settings.setActiveChurnDefinition(id);
    await c.audit.record({
      actorType: "user", actorId: req.user!.id, action: "churn_definition.activated",
      trigger: "manual", accountId: null, inputs: { id }, outputs: {},
      approvalDecision: "not_required", outcome: "success",
    });
    return (await c.repos.settings.getChurnDefinition(id))!;
  });

  app.delete("/api/v1/churn-definitions/:id", { preHandler: requireRole("admin") }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const result = await c.repos.settings.softDeleteChurnDefinition(id);
    if (!result.deleted) {
      if (result.reason === "not_found") throw Errors.notFound("ChurnDefinition", id);
      throw Errors.validation(`Cannot delete the active churn definition (id=${id})`, { reason: result.reason });
    }
    await c.audit.record({
      actorType: "user", actorId: req.user!.id, action: "churn_definition.deleted",
      trigger: "manual", accountId: null, inputs: { id }, outputs: {},
      approvalDecision: "not_required", outcome: "success",
    });
    reply.code(204);
  });
}
