/**
 * Shared agent plumbing: manifest construction, audit record building,
 * service validation, event publication, and best-effort rollback.
 *
 * Agents communicate ONLY through ctx.services and ctx.events (agent-spec.md:
 * Isolation Rules) — this module contains no domain logic, only contract glue.
 */

import { createEvent, EventTypes } from "@verakis/core";
import type {
  AgentContext,
  AgentResult,
  AgentRun,
  AgentServices,
  AuditLog,
  PluginManifest,
} from "@verakis/core";

export function agentManifest(id: string, name: string, capabilities: string[]): PluginManifest {
  return { id, name, version: "1.0.0", author: "Verakis", kind: "agent", capabilities };
}

/**
 * Fully-populated audit record (agent-spec.md: Audit Requirements).
 * Agents take no customer-facing action, so approvalDecision is "not_required".
 */
export function buildAudit(
  manifest: PluginManifest,
  ctx: AgentContext,
  result: AgentResult | null,
  error: string | null,
): Omit<AuditLog, "id" | "timestamp"> {
  return {
    actorType: "agent",
    actorId: manifest.id,
    action: `${manifest.id}.execute`,
    trigger: `${ctx.trigger}:${ctx.triggeredBy}`,
    accountId: typeof ctx.params.accountId === "string" ? ctx.params.accountId : null,
    inputs: { trigger: ctx.trigger, triggeredBy: ctx.triggeredBy, params: ctx.params },
    outputs: result ? { summary: result.summary, itemsProcessed: result.itemsProcessed, ...result.outputs } : { error },
    approvalDecision: "not_required",
    outcome: error ? "failure" : "success",
  };
}

/** Validates that every service the agent depends on is wired into the context. */
export function requireServices(ctx: AgentContext, keys: (keyof AgentServices)[]): string[] {
  const errors: string[] = [];
  if (!ctx.services) return ["AgentContext.services is missing"];
  for (const key of keys) {
    if (!ctx.services[key]) errors.push(`Required service missing: services.${key}`);
  }
  if (!ctx.events) errors.push("AgentContext.events is missing");
  return errors;
}

export async function publishAgentCompleted(ctx: AgentContext, agentId: string, result: AgentResult): Promise<void> {
  await ctx.events.publish(
    createEvent(
      EventTypes.AgentCompleted,
      { agentId, summary: result.summary, itemsProcessed: result.itemsProcessed, outputs: result.outputs },
      ctx.now,
    ),
  );
}

/**
 * Best-effort rollback shared by all built-in agents. Built-in agents only
 * produce analysis artifacts (drafts, reports, tasks awaiting human approval)
 * and never take customer-facing action, so there is nothing irreversible to
 * undo. The explanation is written into the run's output summary so the
 * rollback attempt itself is visible and auditable — never silent.
 */
export async function bestEffortRollback(manifest: PluginManifest, run: AgentRun, reason: string): Promise<void> {
  run.outputSummary = {
    ...run.outputSummary,
    rollback: `Agent "${manifest.id}" rollback is a best-effort no-op: ${reason}`,
  };
}
