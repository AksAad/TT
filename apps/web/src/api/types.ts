// Typed API contract for the Verakis API (/api/v1).

export type RiskCategory = "green" | "amber" | "red";

export interface User {
  id: string;
  email: string;
  name: string;
  role: string;
}

export interface LoginResponse {
  token: string;
  user: User;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
  recovery?: string;
  retryable?: boolean;
  requestId?: string;
}

export interface Account {
  id: string;
  name: string;
  industry: string;
  geography: string;
  planTier: string;
  contractSizeBand: string;
  mrr: number;
  renewalDate: string | null;
  championName: string | null;
  nextQbrDate: string | null;
}

export interface RiskScoreSummary {
  score: number;
  category: RiskCategory;
  primaryRiskFactor: string;
  confidence: number;
  confidenceBand?: string;
  calculatedAt?: string;
}

export interface BriefingItem {
  account: {
    id: string;
    name: string;
    industry: string;
    planTier: string;
    mrr: number;
    renewalDate: string | null;
  };
  riskScore: {
    score: number;
    category: RiskCategory;
    primaryRiskFactor: string;
    confidence: number;
    confidenceBand: string;
    calculatedAt: string;
  };
  scoreDelta7d: number | null;
  narrative: { text: string } | null;
  counterfactual: {
    expectedImpact: string;
    currentState: string;
    targetState: string;
    projectedScore: number;
  } | null;
  outreach: { id: string; status: OutreachStatus; subject: string } | null;
}

export interface BriefingResponse {
  generatedAt: string;
  totals: {
    accounts: number;
    red: number;
    amber: number;
    green: number;
    mrrAtRisk: number;
  };
  items: BriefingItem[];
}

export interface AccountListItem extends Account {
  latestScore: {
    score: number;
    category: RiskCategory;
    primaryRiskFactor: string;
    confidence: number;
  } | null;
}

export interface AccountListResponse {
  items: AccountListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Signal {
  type: string;
  source: string;
  direction: "increases_risk" | "decreases_risk" | null;
  previousAt: string | null;
  label: string;
  category: string;
  unit: string;
  value: number;
  previousValue: number | null;
  observedAt: string;
}

export interface ScoreHistoryPoint {
  score: number;
  category: RiskCategory;
  calculatedAt: string;
}

export interface Narrative {
  text: string;
  explanationConfidence: number;
  generatedBy: string;
  createdAt: string;
}

export interface Counterfactual {
  currentState: string;
  targetState: string;
  expectedImpact: string;
  projectedScore: number;
  signalType: string;
}

export type OutreachStatus = "draft" | "edited" | "approved" | "rejected" | "sent";

/**
 * Provenance for an AI-generated outreach draft. Backend writes this into
 * `reasoning_inputs` on insert. Older drafts may not have it — UI must degrade
 * gracefully.
 */
export type GenerationSource = "llm" | "deterministic_fallback" | string;

export interface OutreachReasoningInputs {
  generationSource?: GenerationSource;
  modelVersion?: string;
  [key: string]: unknown;
}

export interface OutreachDraft {
  id: string;
  accountId: string;
  subject: string;
  body: string;
  status: OutreachStatus;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
  /**
   * Provenance metadata (LLM vs fallback, model version, etc.). Optional for
   * backwards-compatibility with drafts created before this field shipped.
   */
  reasoningInputs?: OutreachReasoningInputs;
}

export type TaskPriority = "low" | "medium" | "high" | "critical";
export type TaskStatus = "open" | "in_progress" | "done" | "canceled";

export interface Task {
  workflowId?: string | null;
  id: string;
  accountId: string;
  title: string;
  description: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  dueDate: string | null;
  suggestedOwner: string | null;
  crmSyncStatus: string | null;
}

export interface AccountDetailResponse {
  account: Account;
  riskScore: RiskScoreSummary | null;
  signals: Signal[];
  scoreHistory: ScoreHistoryPoint[];
  narrative: Narrative | null;
  counterfactual: Counterfactual | null;
  outreach: OutreachDraft | null;
  tasks: Task[];
}

export type AgentRunStatus = "running" | "succeeded" | "failed" | "rolled_back";

export interface AgentRun {
  id: string;
  agentId: string;
  trigger: string;
  status: AgentRunStatus;
  inputSummary: unknown;
  outputSummary: unknown;
  summary?: string | null;
  progressState?: string | null;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
}

export interface AgentInfo {
  enabled: boolean;
  id: string;
  name: string;
  version: string;
  schedule: string | null;
  subscribesTo: string[];
  lastRun: {
    id: string;
    status: AgentRunStatus;
    startedAt: string;
    finishedAt: string | null;
    error: string | null;
  } | null;
}

export type DriftSeverity = "none" | "low" | "moderate" | "high";

export interface DriftReport {
  id: string;
  periodStart: string;
  periodEnd: string;
  scoreDistributionShift: number;
  featureImportanceShift: Record<string, number>;
  severity: DriftSeverity;
  summary: string;
  generatedAt: string;
}

export type SegmentDimension = "industry" | "geography" | "plan_tier" | "contract_size";

export interface SegmentReport {
  previousAvgRiskScore: number | null;
  id: string;
  dimension: SegmentDimension;
  segmentValue: string;
  accountCount: number;
  avgRiskScore: number;
  mrrAtRisk: number;
  deteriorating: boolean;
  generatedAt: string;
}

export interface MrrAtRiskReport {
  total: number;
  byCategory: { red: number; amber: number; green: number };
  trend: Array<{ date: string; mrrAtRisk: number }>;
}

export type SyncStatus = "never" | "success" | "failed";

export interface Integration {
  id: string;
  connectorId: string;
  name: string;
  enabled: boolean;
  readOnly: boolean;
  lastSyncAt: string | null;
  lastSyncStatus: SyncStatus;
  lastSyncError: string | null;
}

export interface ConnectorInfo {
  id: string;
  name: string;
  version: string;
  capabilities: string[];
}

export interface IntegrationsResponse {
  items: Integration[];
  available: ConnectorInfo[];
}

export interface SyncResult {
  accounts: number;
  signals: number;
  warnings: string[];
}

export interface CsvUploadResult {
  rows: number;
  errors: string[];
  accounts: number;
  signals: number;
}

export interface AuditEntry {
  id: string;
  timestamp: string;
  actorType: string;
  actorId: string | null;
  action: string;
  trigger: string | null;
  accountId: string | null;
  inputs: unknown;
  outputs: unknown;
  approvalDecision: string | null;
  outcome: string | null;
}

export interface AuditResponse {
  items: AuditEntry[];
  total: number;
}

export interface ChurnDefinition {
  id: string;
  name: string;
  description: string;
  rule: string;
  active: boolean;
}

export interface Settings {
  outreachRiskThreshold: number;
  criticalRiskThreshold: number;
  aiProvider: string;
  churnDefinitions: ChurnDefinition[];
}

// ---------- New: EP1–EP10 supplemental types ----------

export interface ExecutiveSummary {
  day: string;
  summary: string;
  generatedAt: string;
  generatedByLabel: string;
}

export interface GoogleStatus {
  connected: boolean;
  email: string | null;
  scopes: string[];
  expiresAt: string | null;
  lastRefresh?: {
    at: string | null;
    status: "ok" | "failed" | null;
    error: string | null;
  };
  needsReconnect?: boolean;
}

export interface GoogleStartResponse {
  url: string;
}

// ---- ADR-004 Phase 2: action proposals ----

export type ActionKind =
  | "outreach.send_email"
  | "schedule.book_call"
  | "task.create"
  | "task.escalate"
  | "save.run_playbook"
  | "crm.update_field";

export interface ExpectedImpact {
  metric: "risk_score_delta" | "mrr_retained" | "task_closed";
  estimate: number;
  basis: "historical" | "heuristic" | "model";
}

export type ApprovalDecision = "approved" | "rejected" | "autonomous" | "blocked";

export interface ProposalApproval {
  id: string;
  proposalId: string;
  decidedBy: string | null;
  decision: ApprovalDecision;
  reason: string;
  decidedAt: string;
}

export interface ActionProposal {
  id: string;
  accountId: string;
  kind: ActionKind;
  rationale: string;
  supportingSignals: string[];
  confidence: number;
  expectedImpact: ExpectedImpact;
  payload: Record<string, unknown>;
  supersededBy: string | null;
  createdAt: string;
  latestApproval?: ProposalApproval | null;
}

export interface ProposalApprovalResponse {
  approval: ProposalApproval;
  executor?: { ok: true; outreachId: string } | { ok: false; reason: string };
}

export interface ProposalsResponse {
  items: ActionProposal[];
}

export type CallProvider = "google" | "teams_deeplink";

export interface ScheduledCall {
  id: string;
  accountId: string;
  subject: string | null;
  externalEventId: string | null;
  startTime: string;
  endTime: string;
  attendees: string[];
  agenda: string;
  provider: CallProvider | "outlook_deeplink";
  eventLink: string | null;
  meetLink: string | null;
  deepLink: string | null;
  outreachId: string | null;
  createdAt: string;
}

export interface ScheduleCallRequest {
  startTime: string;
  endTime: string;
  attendees: string[];
  agenda: string;
  subject?: string;
  provider?: CallProvider;
  outreachId?: string;
}

export type ScheduleCallResponse = ScheduledCall;

export type DeliveryChannel = "gmail" | "outlook_mailto";

export interface OutreachDeliveryResponse {
  channel: DeliveryChannel;
  openUrl: string;
  draftId?: string | null;
}

export interface AuditSummary {
  id: string;
  summary: string;
  cached: boolean;
}

export interface AuditSummariesBatchResponse {
  existing: Record<string, string>;
}

export type ThemePreference = "light";

export interface DashboardHeaderMetrics {
  accountsAtRisk: number;
  mrrAtRisk: number;
  agentsActive: number;
}

export interface MrrForecastWindow {
  days: number;
  mrrAtRisk: number;
  accounts: number;
}

export interface MrrForecastResponse {
  windows: MrrForecastWindow[];
  total: number;
}

export interface AuditCategory {
  key: string;
  label: string;
}

export interface AuditCategoriesResponse {
  categories: AuditCategory[];
}

export interface ChurnDefinitionsResponse {
  items: ChurnDefinition[];
  allowedRules: string[];
}

export interface UserPreferences {
  theme: ThemePreference;
  sidebarCollapsed: boolean;
}

export interface BulkGenerateOutreachResult {
  generated: number;
  failed: number;
  results: Array<{ accountId: string; outreachId?: string; status: string; error?: string }>;
  reminder: string;
}

// ---- Phase B: Approval Policies ----

export type DecisionMode =
  | "require_each"
  | "approve_once"
  | "always_approve"
  | "always_require"
  | "block";

export interface ApprovalPolicy {
  id: string;
  ownerUserId: string;
  kind: ActionKind | null;
  accountId: string | null;
  mode: DecisionMode;
  budgetRemaining: number | null;
  expiresAt: string | null;
  reason: string;
  createdAt: string;
}

export interface NewApprovalPolicy {
  kind: ActionKind | null;
  accountId: string | null;
  mode: DecisionMode;
  budgetRemaining?: number | null;
  expiresAt?: string | null;
  reason?: string;
}

// ---- Phase C: Inbox + Impact ----

export interface ImpactResult {
  score: number;
  components: {
    riskWeight: number;
    mrrWeight: number;
    renewalProximityWeight: number;
    daysToRenewal: number | null;
  };
}

export interface InboxItem extends ActionProposal {
  account: { id: string; name: string; mrr: number; renewalDate: string | null };
  riskScore: number;
  impact: ImpactResult;
}

// ---- Phase A: Connector Health ----

export type ConnectorState = "connected" | "degraded" | "failed" | "disconnected";

export interface ConnectorHealthSnapshot {
  id: string;
  connectorId: string;
  userId: string | null;
  state: ConnectorState;
  probeAt: string;
  latencyMs: number | null;
  detail: string | null;
  recovery: string | null;
  metadata: Record<string, unknown>;
}

export interface ConnectorHealthReport {
  connectorId: string;
  state: ConnectorState;
  latencyMs: number | null;
  detail: string;
  recovery: string | null;
  metadata: Record<string, unknown>;
}

// ---- Updated Phase A: Google status now includes refresh diagnostics ----

export interface GoogleRefreshStatus {
  at: string | null;
  status: "ok" | "failed" | null;
  error: string | null;
}

export interface BulkScheduleCallsResult {
  scheduled: number;
  failed: number;
  items: Array<{
    accountId: string;
    accountName?: string;
    callId?: string;
    provider?: CallProvider;
    eventLink?: string | null;
    deepLink?: string | null;
    error?: string;
  }>;
  gapMinutes: number;
}
