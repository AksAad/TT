/**
 * @verakis/agents
 *
 * Purpose: the six built-in Verakis agents. Each implements core's
 * AgentPlugin contract, lives in its own file, and communicates exclusively
 * through ctx.services and ctx.events — never by importing other domains
 * (agent-spec.md: Isolation Rules).
 * Dependencies: @verakis/core only.
 * Extension points: third parties implement AgentPlugin directly and register
 * via the plugin registry; nothing here needs modification.
 */

import type { AgentPlugin } from "@verakis/core";
import type { AgentConfig } from "./config";
import { AnomalyEscalationAgent } from "./anomaly-escalation";
import { DriftMonitorAgent } from "./drift-monitor";
import { MorningBriefingAgent } from "./morning-briefing";
import { QbrPrepAgent } from "./qbr-prep";
import { SavePlaybookAgent } from "./save-playbook";
import { SegmentHealthAgent } from "./segment-health";

export type { AgentConfig } from "./config";
export { DEFAULT_AGENT_CONFIG } from "./config";
export { MorningBriefingAgent } from "./morning-briefing";
export { DriftMonitorAgent, classifyPsiSeverity, populationStabilityIndex } from "./drift-monitor";
export { AnomalyEscalationAgent } from "./anomaly-escalation";
export { QbrPrepAgent } from "./qbr-prep";
export { SavePlaybookAgent } from "./save-playbook";
export { SegmentHealthAgent } from "./segment-health";

/** Fresh instances of all six built-in agents sharing one configuration. */
export function createBuiltinAgents(config: AgentConfig): AgentPlugin[] {
  return [
    new MorningBriefingAgent(config),
    new DriftMonitorAgent(config),
    new AnomalyEscalationAgent(config),
    new QbrPrepAgent(config),
    new SavePlaybookAgent(config),
    new SegmentHealthAgent(config),
  ];
}
