import { Errors } from "@verakis/core";
import type { SettingsRepository } from "../repositories/settings";

// Tool ownership is independent of which subagent requests a shared read.
// A paused specialist's tool cannot be recovered through another delegate or MCP.
export const toolOwners = new Map([
  ["summarize_account", "account_intel_agent"],
  ["list_at_risk_accounts", "account_intel_agent"],
  ["query_audit", "account_intel_agent"],
  ["schedule_call", "calendar_agent"],
  ["probe_connector_health", "connector_health_agent"],
  ["generate_outreach", "outreach_agent"],
  ["create_task", "task_agent"],
  ["analyze_thread", "thread_analyst"],
  ["coordinate_follow_up", "follow_up_coordinator"],
  ["analyze_revenue", "revenue_analyst"],
  ["measure_outcome", "outcome_measurement"],
]);

export const permissionKey = (id: string) => "agent.enabled." + id;
type Reader = Pick<SettingsRepository, "get">;

// Settings come only from the deployment's verified workspace database.
// No module cache: each execution re-reads policy, including queued actions.
export async function agentEnabled(settings: Reader, id: string) {
  return (await settings.get<unknown>(permissionKey(id), true)) === true;
}

export async function requireAgent(settings: Reader, id: string) {
  if (!await agentEnabled(settings, id)) throw Errors.forbidden("run a paused agent (" + id + ")");
}
