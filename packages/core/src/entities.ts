/**
 * Core business entities (spec: DATABASE REQUIREMENTS).
 * Pure domain types — no persistence or framework concerns.
 */

export type RiskCategory = "green" | "amber" | "red";

/** Risk classification thresholds (R1). Single source of truth for the whole product. */
export const RISK_THRESHOLDS = { greenMax: 39, amberMax: 70 } as const;

export function classifyRisk(score: number): RiskCategory {
  if (score <= RISK_THRESHOLDS.greenMax) return "green";
  if (score <= RISK_THRESHOLDS.amberMax) return "amber";
  return "red";
}

export interface Account {
  id: string;
  externalIds: Record<string, string>; // source system -> external id
  name: string;
  industry: string | null;
  geography: string | null;
  planTier: string | null;
  contractSizeBand: string | null; // e.g. "<10k" | "10k-50k" | "50k-250k" | ">250k"
  mrr: number;
  renewalDate: string | null; // ISO date
  ownerUserId: string | null;
  championName: string | null;
  nextQbrDate: string | null; // ISO date
  createdAt: string;
  updatedAt: string;
}

export interface Signal {
  id: string;
  accountId: string;
  type: string; // key into the signal catalog
  value: number;
  source: string; // connector id or "manual"/"csv"
  observedAt: string;
  ingestedAt: string;
  metadata: Record<string, unknown>;
}

export interface SignalContribution {
  signalType: string;
  label: string;
  rawValue: number;
  previousValue: number | null;
  normalizedRisk: number; // 0..1 contribution of this signal
  weight: number;
  weightedContribution: number; // weight * normalizedRisk, in score points
}

export interface RiskScore {
  id: string;
  accountId: string;
  score: number; // 0..100
  category: RiskCategory;
  primaryRiskFactor: string; // signal label of biggest contributor
  contributions: SignalContribution[];
  confidence: number; // 0..100
  confidenceBand: "low" | "medium" | "high";
  churnDefinitionId: string;
  modelVersion: string;
  calculatedAt: string;
}

export interface ChurnDefinition {
  id: string;
  name: string;
  description: string;
  /** e.g. "renewal_not_executed" | "subscription_canceled" | "mrr_reduction_50" | "inactive_90d" */
  rule: string;
  active: boolean;
}

export interface Narrative {
  id: string;
  accountId: string;
  riskScoreId: string;
  text: string;
  explanationConfidence: number; // 0..100
  reasoningInputs: Record<string, unknown>; // signals/values the generation saw (AI transparency)
  generatedBy: string; // provider id + model
  createdAt: string;
}

export interface Counterfactual {
  id: string;
  accountId: string;
  riskScoreId: string;
  signalType: string;
  currentState: string;
  targetState: string;
  currentValue: number;
  targetValue: number;
  projectedScore: number;
  expectedImpact: string; // plain-English impact statement
  createdAt: string;
}

export type OutreachStatus = "draft" | "edited" | "approved" | "rejected" | "sent";

export interface OutreachDraft {
  id: string;
  accountId: string;
  riskScoreId: string | null;
  subject: string;
  body: string;
  status: OutreachStatus;
  reasoningInputs: Record<string, unknown>;
  generatedBy: string;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type TaskPriority = "low" | "medium" | "high" | "critical";
export type TaskStatus = "open" | "in_progress" | "done" | "canceled";

export interface FollowUpTask {
  id: string;
  accountId: string;
  outreachId: string | null;
  title: string;
  description: string;
  priority: TaskPriority;
  status: TaskStatus;
  dueDate: string;
  suggestedOwner: string | null;
  crmSyncStatus: "pending" | "synced" | "failed" | "not_configured";
  crmExternalId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AgentRunStatus = "running" | "succeeded" | "failed" | "rolled_back";

export interface AgentRun {
  id: string;
  agentId: string;
  trigger: "schedule" | "event" | "manual";
  status: AgentRunStatus;
  inputSummary: Record<string, unknown>;
  outputSummary: Record<string, unknown>;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
}

export interface AuditLog {
  id: string;
  timestamp: string;
  actorType: "user" | "agent" | "system";
  actorId: string;
  action: string;
  trigger: string;
  accountId: string | null;
  inputs: Record<string, unknown>;
  outputs: Record<string, unknown>;
  approvalDecision:
    | "approved"
    | "rejected"
    | "not_required"
    | "autonomous"
    | "edited_approved"
    | "approved_once"
    | "blocked"
    | null;
  outcome: "success" | "failure";
  /** Phase B: optional metadata that links audit to AI runs + evidence. */
  correlationId?: string | null;
  promptVersion?: string | null;
  modelVersion?: string | null;
  connectorId?: string | null;
  evidenceRefs?: Array<Record<string, unknown>> | null;
}

export interface SegmentReport {
  id: string;
  dimension: "industry" | "geography" | "plan_tier" | "contract_size";
  segmentValue: string;
  accountCount: number;
  avgRiskScore: number;
  previousAvgRiskScore: number | null;
  mrrAtRisk: number;
  deteriorating: boolean;
  details: Record<string, unknown>;
  generatedAt: string;
}

export interface DriftReport {
  id: string;
  periodStart: string;
  periodEnd: string;
  featureImportanceShift: Record<string, number>;
  scoreDistributionShift: number; // population stability index
  cohortDrift: Record<string, number>;
  predictionBehaviorChange: string;
  severity: "none" | "low" | "moderate" | "high";
  summary: string;
  generatedAt: string;
}

export type UserRole = "admin" | "cs_manager" | "cs_leadership" | "revops" | "readonly";

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
}

export interface IntegrationConfig {
  id: string;
  connectorId: string; // plugin id, e.g. "salesforce"
  name: string;
  enabled: boolean;
  readOnly: boolean;
  settings: Record<string, unknown>; // non-secret settings only
  lastSyncAt: string | null;
  lastSyncStatus: "never" | "success" | "failed";
  lastSyncError: string | null;
  createdAt: string;
  updatedAt: string;
}
