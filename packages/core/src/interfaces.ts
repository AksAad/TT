/**
 * Plugin and provider contracts (plugin-spec.md).
 * Every extension point in Verakis is defined here; implementations live in
 * packages/connectors, packages/agents, packages/ai, or third-party plugins.
 */

import type { Account, AgentRun, AuditLog, Signal } from "./entities";
import type { EventBus } from "./events";

// ---------------------------------------------------------------------------
// Plugin manifest
// ---------------------------------------------------------------------------

export type PluginKind = "connector" | "agent" | "signal" | "workflow" | "ai-provider" | "notification";

export interface PluginManifest {
  id: string;
  name: string;
  version: string; // semver
  author: string;
  kind: PluginKind;
  capabilities: string[];
  dependencies?: string[];
}

// ---------------------------------------------------------------------------
// Connector plugins
// ---------------------------------------------------------------------------

export interface ConnectorAuthConfig {
  /** Secrets are resolved from the secret store at runtime, never persisted in settings. */
  secrets: Record<string, string>;
  settings: Record<string, unknown>;
}

export interface SyncResult {
  accounts: Partial<Account>[];
  signals: Omit<Signal, "id" | "ingestedAt">[];
  /** Cursor to resume incremental sync; connector-specific. */
  cursor: string | null;
  warnings: string[];
}

export interface HealthCheckResult {
  healthy: boolean;
  message: string;
}

export interface ConnectorPlugin {
  manifest: PluginManifest;
  connect(config: ConnectorAuthConfig): Promise<void>;
  disconnect(): Promise<void>;
  validate(config: ConnectorAuthConfig): Promise<{ valid: boolean; errors: string[] }>;
  sync(cursor: string | null): Promise<SyncResult>;
  healthCheck(): Promise<HealthCheckResult>;
}

// ---------------------------------------------------------------------------
// Agent plugins
// ---------------------------------------------------------------------------

export interface AgentContext {
  trigger: "schedule" | "event" | "manual";
  triggeredBy: string; // user id, event type, or "scheduler"
  params: Record<string, unknown>;
  events: EventBus;
  services: AgentServices;
  now: () => Date;
}

/**
 * Capability surface agents are allowed to use. Agents never touch
 * repositories or external systems directly — everything passes through
 * these audited service interfaces (agent-spec.md: Agent Rules).
 */
export interface AgentServices {
  accounts: AccountReader;
  signals: SignalReader;
  scoring: ScoringService;
  narratives: NarrativeService;
  counterfactuals: CounterfactualService;
  outreach: OutreachDraftService;
  tasks: TaskDraftService;
  reports: ReportWriter;
  escalations: EscalationService;
}

export interface AgentResult {
  summary: string;
  outputs: Record<string, unknown>;
  itemsProcessed: number;
}

export interface AgentPlugin {
  manifest: PluginManifest;
  /** Cron expression or null for event-driven agents. */
  schedule: string | null;
  /** Event types that trigger this agent (for event-driven agents). */
  subscribesTo: string[];
  validate(ctx: AgentContext): Promise<{ valid: boolean; errors: string[] }>;
  execute(ctx: AgentContext): Promise<AgentResult>;
  summarize(result: AgentResult): string;
  audit(ctx: AgentContext, result: AgentResult | null, error: string | null): Omit<AuditLog, "id" | "timestamp">;
  rollback(ctx: AgentContext, run: AgentRun): Promise<void>;
}

// ---------------------------------------------------------------------------
// Service interfaces consumed by agents (implemented in apps/api application layer)
// ---------------------------------------------------------------------------

import type {
  Counterfactual,
  DriftReport,
  FollowUpTask,
  Narrative,
  OutreachDraft,
  RiskScore,
  SegmentReport,
  TaskPriority,
} from "./entities";

export interface AccountReader {
  list(filter?: { minScore?: number; limit?: number }): Promise<Account[]>;
  get(id: string): Promise<Account | null>;
  withUpcomingQbr(withinHours: number): Promise<Account[]>;
}

export interface SignalReader {
  latestForAccount(accountId: string): Promise<Signal[]>;
  historyForAccount(accountId: string, signalType: string, limit?: number): Promise<Signal[]>;
}

export interface ScoringService {
  latestScore(accountId: string): Promise<RiskScore | null>;
  scoreHistory(accountId: string, limit?: number): Promise<RiskScore[]>;
  recalculate(accountId: string): Promise<RiskScore>;
  allLatestScores(): Promise<RiskScore[]>;
}

export interface NarrativeService {
  generate(accountId: string, riskScoreId: string): Promise<Narrative>;
  latest(accountId: string): Promise<Narrative | null>;
}

export interface CounterfactualService {
  generate(accountId: string, riskScoreId: string): Promise<Counterfactual>;
  latest(accountId: string): Promise<Counterfactual | null>;
}

export interface OutreachDraftService {
  generateDraft(accountId: string, riskScoreId: string): Promise<OutreachDraft>;
  latest(accountId: string): Promise<OutreachDraft | null>;
}

export interface TaskDraftService {
  create(input: {
    accountId: string;
    outreachId?: string | null;
    title: string;
    description: string;
    priority: TaskPriority;
    dueDate: string;
    suggestedOwner?: string | null;
  }): Promise<FollowUpTask>;
}

export interface ReportWriter {
  saveSegmentReports(reports: Omit<SegmentReport, "id" | "generatedAt">[]): Promise<SegmentReport[]>;
  saveDriftReport(report: Omit<DriftReport, "id" | "generatedAt">): Promise<DriftReport>;
}

export interface EscalationService {
  escalate(input: {
    accountId: string;
    reason: string;
    severity: "high" | "critical";
    context: Record<string, unknown>;
  }): Promise<void>;
}

// ---------------------------------------------------------------------------
// Signal provider plugins
// ---------------------------------------------------------------------------

export interface SignalProvider {
  manifest: PluginManifest;
  fetch(accountExternalId: string): Promise<Record<string, number>>;
  normalize(raw: Record<string, unknown>): Omit<Signal, "id" | "ingestedAt">[];
  validate(raw: Record<string, unknown>): { valid: boolean; errors: string[] };
}

// ---------------------------------------------------------------------------
// Workflow provider plugins
// ---------------------------------------------------------------------------

export interface WorkflowProvider {
  manifest: PluginManifest;
  trigger(event: string, payload: Record<string, unknown>): Promise<boolean>;
  execute(payload: Record<string, unknown>): Promise<Record<string, unknown>>;
  rollback(executionId: string): Promise<void>;
}

// ---------------------------------------------------------------------------
// AI provider plugins
// ---------------------------------------------------------------------------

export interface AIGenerateRequest {
  purpose: "narrative" | "counterfactual" | "outreach";
  system: string;
  prompt: string;
  maxTokens?: number;
}

export interface AIGenerateResponse {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export interface AIProvider {
  manifest: PluginManifest;
  generate(req: AIGenerateRequest): Promise<AIGenerateResponse>;
  healthCheck(): Promise<HealthCheckResult>;
  tokenEstimate(text: string): number;
}

// ---------------------------------------------------------------------------
// Notification provider plugins
// ---------------------------------------------------------------------------

export interface NotificationProvider {
  manifest: PluginManifest;
  notify(input: { title: string; body: string; severity: "info" | "high" | "critical"; accountId?: string }): Promise<void>;
}

// ---------------------------------------------------------------------------
// Audit sink
// ---------------------------------------------------------------------------

export interface AuditSink {
  /** Append-only. Implementations must reject updates and deletes. */
  record(entry: Omit<AuditLog, "id" | "timestamp">): Promise<AuditLog>;
}
