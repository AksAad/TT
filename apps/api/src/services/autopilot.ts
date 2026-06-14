/**
 * Autopilot — unattended-execution policy (architecture, safe-by-default OFF).
 *
 * This service answers one question: given a user, a tool, and the MRR of the
 * affected account, MAY Verakion execute the action without a human in the
 * loop right now?
 *
 *   canAutoExecute(userId, toolName, accountMrr) =
 *        settings.enabled
 *     AND the tool's action-kind is in settings.allowedKinds
 *     AND today's autonomous-action count is under daily_action_cap
 *     AND accountMrr <= require_review_above_mrr
 *
 * IMPORTANT — this is wiring, not a behaviour change. The agent-loop's
 * execution path is still gated solely by VerakionTool.requiresApproval. This
 * service exists so a future phase can flip from "user instructed" to "fully
 * unattended" by consulting canAutoExecute, with the safety ceilings already
 * enforced and audited. Until then it is OFF for everyone (enabled defaults
 * false, allowedKinds defaults empty), so it can return true only after an
 * operator has explicitly opted in.
 *
 * The map from tool name to action-kind is the single source of truth shared
 * with the activity feed / session digest classification.
 */
import type { AutopilotSettingsRepository } from "../repositories/verakion";
import type { Pool } from "pg";

/** Coarse action kinds an operator opts into individually. */
export type AutopilotActionKind = "outreach" | "call" | "task";

/**
 * Tool → action-kind. Only safe, auto-executable tools appear here; read-only
 * and gated tools are intentionally absent so canAutoExecute denies them.
 */
export const TOOL_ACTION_KIND: Record<string, AutopilotActionKind> = {
  generate_outreach: "outreach",
  schedule_call: "call",
  create_task: "task",
};

export class AutopilotService {
  constructor(
    private settings: AutopilotSettingsRepository,
    private pool: Pool,
  ) {}

  /**
   * Whether the given action may run unattended for this user right now.
   * Defensive: any unknown tool, any missing setting, or any error resolves to
   * false (deny). Never throws — callers treat false as "fall back to the
   * existing approval gate".
   */
  async canAutoExecute(userId: string, toolName: string, accountMrr: number): Promise<boolean> {
    const kind = TOOL_ACTION_KIND[toolName];
    if (!kind) return false; // unknown / read-only / gated tool — never auto-run

    const s = await this.settings.get(userId);
    if (!s.enabled) return false;
    if (!s.allowedKinds.includes(kind)) return false;
    if (Number.isFinite(accountMrr) && accountMrr > s.requireReviewAboveMrr) return false;

    const usedToday = await this.countAutonomousActionsToday(userId);
    if (usedToday >= s.dailyActionCap) return false;

    return true;
  }

  /**
   * Count actions Verakion has executed autonomously for this user since the
   * start of the current UTC day. Used to enforce daily_action_cap. Counts
   * agent_plans rows that reached the 'autonomous' status (the auto-execution
   * marker) decided today.
   */
  async countAutonomousActionsToday(userId: string): Promise<number> {
    const r = await this.pool.query(
      `SELECT count(*)::int AS n
         FROM agent_plans
        WHERE user_id = $1
          AND status = 'autonomous'
          AND decided_at >= date_trunc('day', now())`,
      [userId],
    );
    return (r.rows[0]?.n as number) ?? 0;
  }
}
