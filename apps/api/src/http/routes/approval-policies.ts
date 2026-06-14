/**
 * Phase B — Approval Policies HTTP surface.
 *
 *   GET    /api/v1/approval-policies              list policies for current user
 *   POST   /api/v1/approval-policies              create a new policy (cs_manager+)
 *   DELETE /api/v1/approval-policies/:id          revoke a policy (cs_manager+)
 *
 * Policies are per-user so each CSM controls their own automation surface.
 * A "global" rule for the org would be an admin-scoped policy in a later phase.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Errors } from "@verakis/core";
import type { Container } from "../../container";
import { requireRole } from "../auth";

const KIND = z.enum([
  "outreach.send_email",
  "schedule.book_call",
  "task.create",
  "task.escalate",
  "save.run_playbook",
  "crm.update_field",
]);

const MODE = z.enum([
  "require_each",
  "approve_once",
  "always_approve",
  "always_require",
  "block",
]);

export function registerApprovalPolicyRoutes(app: FastifyInstance, c: Container): void {
  app.get("/api/v1/approval-policies", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    return { items: await c.repos.approvalPolicies.list(req.user.id) };
  });

  app.post(
    "/api/v1/approval-policies",
    { preHandler: requireRole("cs_manager") },
    async (req) => {
      if (!req.user) throw Errors.unauthorized();
      const body = z
        .object({
          kind: KIND.nullable(),
          accountId: z.string().uuid().nullable(),
          mode: MODE,
          budgetRemaining: z.number().int().positive().max(1000).nullable().optional(),
          expiresAt: z.string().datetime().nullable().optional(),
          reason: z.string().max(500).default(""),
        })
        .parse(req.body);

      if (body.mode === "approve_once" && !body.budgetRemaining) {
        throw Errors.validation("approve_once mode requires a positive budgetRemaining", {});
      }
      if (body.accountId) {
        const exists = await c.repos.accounts.get(body.accountId);
        if (!exists) throw Errors.notFound("Account", body.accountId);
      }

      const policy = await c.repos.approvalPolicies.insert({
        ownerUserId: req.user.id,
        kind: body.kind,
        accountId: body.accountId,
        mode: body.mode,
        budgetRemaining: body.budgetRemaining ?? null,
        expiresAt: body.expiresAt ?? null,
        reason: body.reason,
      });
      await c.audit.record({
        actorType: "user",
        actorId: req.user.id,
        action: "approval_policy.created",
        trigger: "manual",
        accountId: body.accountId,
        inputs: { kind: body.kind, mode: body.mode, budget: body.budgetRemaining ?? null },
        outputs: { policyId: policy.id },
        approvalDecision: "not_required",
        outcome: "success",
      });
      return policy;
    },
  );

  app.delete(
    "/api/v1/approval-policies/:id",
    { preHandler: requireRole("cs_manager") },
    async (req) => {
      if (!req.user) throw Errors.unauthorized();
      const { id } = req.params as { id: string };
      const ok = await c.repos.approvalPolicies.delete(req.user.id, id);
      if (!ok) throw Errors.notFound("ApprovalPolicy", id);
      await c.audit.record({
        actorType: "user",
        actorId: req.user.id,
        action: "approval_policy.deleted",
        trigger: "manual",
        accountId: null,
        inputs: { policyId: id },
        outputs: {},
        approvalDecision: "not_required",
        outcome: "success",
      });
      return { ok: true };
    },
  );
}
