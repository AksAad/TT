/**
 * Agent configuration shared by all built-in agents.
 * Thresholds align with core RISK_THRESHOLDS (green <=39, amber <=70, red >70).
 */

export interface AgentConfig {
  /** Score at or above which the Morning Briefing Agent generates outreach drafts. */
  outreachRiskThreshold: number;
  /** Score at or above which the Save Playbook Agent triggers churn recovery. */
  criticalRiskThreshold: number;
  /** Maximum accounts included in the morning briefing. */
  briefingAccountLimit: number;
  /**
   * Idempotency hook for the Save Playbook Agent: returns true when a critical
   * follow-up task was already created for this account's current score.
   * Defaults to () => false (always handle).
   */
  alreadyHandled?: (accountId: string) => Promise<boolean>;
}

export const DEFAULT_AGENT_CONFIG: AgentConfig = {
  outreachRiskThreshold: 55,
  criticalRiskThreshold: 71,
  briefingAccountLimit: 10,
};
