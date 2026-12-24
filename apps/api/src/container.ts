/**
 * Composition root (dependency injection).
 * The only place where infrastructure, providers, plugins, and domain
 * services are wired together.
 */
import type { Pool } from "pg";
import {
  AgentPlugin,
  AgentServices,
  ConnectorPlugin,
  InMemoryEventBus,
  PluginRegistry,
} from "@verakis/core";
import { DEFAULT_CHURN_DEFINITIONS, RiskEngine } from "@verakis/scoring";
import { createAIProvider, NarrativeGenerator, OutreachGenerator, BriefingGenerator } from "@verakis/ai";
import { buildLlmProvider } from "./llm";
import { AuditService, attachAuditTrail } from "@verakis/audit";
import { createBuiltinAgents } from "@verakis/agents";
import { createBuiltinConnectors } from "@verakis/connectors";
import { loadPlugins } from "@verakis/plugins";
import type { Config } from "./config";
import { getPool } from "./db/pool";
import { AccountRepository } from "./repositories/accounts";
import { SignalRepository } from "./repositories/signals";
import { RiskScoreRepository } from "./repositories/scores";
import { CounterfactualRepository, NarrativeRepository, OutreachRepository } from "./repositories/ai-artifacts";
import { TaskRepository } from "./repositories/tasks";
import { AgentRunRepository } from "./repositories/agent-runs";
import { PgAuditStore } from "./repositories/audit";
import { ReportRepository } from "./repositories/reports";
import { IntegrationRepository } from "./repositories/integrations";
import { UserRepository } from "./repositories/users";
import { SettingsRepository } from "./repositories/settings";
import { GoogleTokenRepository } from "./repositories/google-tokens";
import { ActionProposalRepository } from "./repositories/proposals";
import { ProposalApprovalRepository } from "./repositories/proposal-approvals";
import { ApprovalPolicyRepository } from "./repositories/approval-policies";
import { ProposalEditRepository } from "./repositories/proposal-edits";
import { ConnectorHealthRepository } from "./repositories/connector-health";
import { ApprovalGateway } from "./services/approval-gateway";
import { ConnectorHealthService } from "./services/connector-health";
import { TokenCipher } from "./crypto/token-cipher";
import {
  AgentExecutionRepository,
  AgentMemoryRepository,
  AgentPlanRepository,
  AutopilotSettingsRepository,
  ChatMessageRepository,
  ChatThreadRepository,
  ExecutionTraceRepository,
} from "./repositories/verakion";
import { VerakionService } from "./agents/verakion";
import { AutopilotService } from "./services/autopilot";
import {
  AuditSummaryRepository,
  DashboardSummaryRepository,
  ScheduledCallRepository,
  UserPreferenceRepository,
} from "./repositories/ep-extras";
import { loadGoogleClient } from "./services/google-config";
import { GoogleAccountService } from "./services/google-account";
import {
  AccountReaderService,
  CounterfactualApplicationService,
  EscalationApplicationService,
  NarrativeApplicationService,
  OutreachApplicationService,
  ReportWriterService,
  ScoringApplicationService,
  SignalReaderService,
  TaskApplicationService,
} from "./services/domain-services";
import { IngestionService } from "./services/ingestion";
import { AgentRunner } from "./agents/runner";
import { AgentScheduler } from "./agents/scheduler";

export interface Container {
  workspaceId: string;
  config: Config;
  pool: Pool;
  events: InMemoryEventBus;
  registry: PluginRegistry;
  repos: {
    accounts: AccountRepository;
    signals: SignalRepository;
    scores: RiskScoreRepository;
    narratives: NarrativeRepository;
    counterfactuals: CounterfactualRepository;
    outreach: OutreachRepository;
    tasks: TaskRepository;
    agentRuns: AgentRunRepository;
    audit: PgAuditStore;
    reports: ReportRepository;
    integrations: IntegrationRepository;
    users: UserRepository;
    settings: SettingsRepository;
    googleTokens: GoogleTokenRepository;
    proposals: ActionProposalRepository;
    proposalApprovals: ProposalApprovalRepository;
    approvalPolicies: ApprovalPolicyRepository;
    proposalEdits: ProposalEditRepository;
    connectorHealth: ConnectorHealthRepository;
    chatThreads: ChatThreadRepository;
    chatMessages: ChatMessageRepository;
    agentMemory: AgentMemoryRepository;
    agentPlans: AgentPlanRepository;
    agentExecutions: AgentExecutionRepository;
    executionTrace: ExecutionTraceRepository;
    autopilotSettings: AutopilotSettingsRepository;
    dashboardSummaries: DashboardSummaryRepository;
    scheduledCalls: ScheduledCallRepository;
    auditSummaries: AuditSummaryRepository;
    userPrefs: UserPreferenceRepository;
  };
  audit: AuditService;
  google: GoogleAccountService;
  gateway: ApprovalGateway;
  health: ConnectorHealthService;
  verakion: VerakionService;
  autopilot: AutopilotService;
  services: AgentServices;
  ingestion: IngestionService;
  agents: AgentPlugin[];
  thresholds: {outreachRiskThreshold:number;criticalRiskThreshold:number};
  connectors: ConnectorPlugin[];
  runner: AgentRunner;
  scheduler: AgentScheduler;
}

export async function buildContainer(config: Config): Promise<Container> {
  const pool = getPool(config.DATABASE_URL);
  const workspaceId: string = (await pool.query("SELECT id FROM workspace_identity")).rows[0].id;
  if (config.WORKSPACE_ID && config.WORKSPACE_ID !== workspaceId)
    throw new Error("Configured workspace does not match this database.");
  if (config.NODE_ENV==="production" && !config.WORKSPACE_ID)
    throw new Error("Pin WORKSPACE_ID to the provisioned database identity before production startup.");
  const events = new InMemoryEventBus();
  events.onHandlerError = (event, err) =>
    console.error(`Event handler failed for ${event.type}: ${(err as Error).message}`);

  const repos = {
    accounts: new AccountRepository(pool),
    signals: new SignalRepository(pool),
    scores: new RiskScoreRepository(pool),
    narratives: new NarrativeRepository(pool),
    counterfactuals: new CounterfactualRepository(pool),
    outreach: new OutreachRepository(pool),
    tasks: new TaskRepository(pool),
    agentRuns: new AgentRunRepository(pool),
    audit: new PgAuditStore(pool),
    reports: new ReportRepository(pool),
    integrations: new IntegrationRepository(pool),
    users: new UserRepository(pool),
    settings: new SettingsRepository(pool),
    googleTokens: new GoogleTokenRepository(pool, new TokenCipher(config.ENCRYPTION_KEY)),
    proposals: new ActionProposalRepository(pool),
    proposalApprovals: new ProposalApprovalRepository(pool),
    approvalPolicies: new ApprovalPolicyRepository(pool),
    proposalEdits: new ProposalEditRepository(pool),
    connectorHealth: new ConnectorHealthRepository(pool),
    chatThreads: new ChatThreadRepository(pool),
    chatMessages: new ChatMessageRepository(pool),
    agentMemory: new AgentMemoryRepository(pool),
    agentPlans: new AgentPlanRepository(pool),
    agentExecutions: new AgentExecutionRepository(pool),
    executionTrace: new ExecutionTraceRepository(pool),
    autopilotSettings: new AutopilotSettingsRepository(pool),
    dashboardSummaries: new DashboardSummaryRepository(pool),
    scheduledCalls: new ScheduledCallRepository(pool),
    auditSummaries: new AuditSummaryRepository(pool),
    userPrefs: new UserPreferenceRepository(pool),
  };

  await loadGoogleClient(repos.settings, config, workspaceId);
  const google = new GoogleAccountService(
    {
      get clientId() { return config.GOOGLE_CLIENT_ID; },
      get clientSecret() { return config.GOOGLE_CLIENT_SECRET; },
      redirectUri: config.GOOGLE_REDIRECT_URI,
    },
    repos.googleTokens
  );

  const audit = new AuditService(repos.audit);
  attachAuditTrail(events, audit);

  // AI layer: replaceable through configuration only (spec: AI REQUIREMENTS).
  // The legacy AIProvider (deterministic offline) is kept as the final
  // fallback when both OpenRouter and Gemini are unreachable. The
  // LlmProvider built via buildLlmProvider() is the primary path.
  const aiProvider = createAIProvider({
    provider: config.AI_PROVIDER,
    anthropicApiKey: config.ANTHROPIC_API_KEY,
    model: config.AI_NARRATIVE_MODEL,
  });
  const llmClient = buildLlmProvider(config);
  const narrativeGenerator = new NarrativeGenerator(aiProvider, {
    llm: llmClient.available() ? llmClient : null,
    model: config.VERAKION_ORCHESTRATOR_MODEL,
  });
  const outreachGenerator = new OutreachGenerator(aiProvider, {
    llm: llmClient.available() ? llmClient : null,
    model: config.VERAKION_ORCHESTRATOR_MODEL,
  });
  const briefingGenerator = new BriefingGenerator(
    aiProvider,
    llmClient.available() ? llmClient : null,
    config.VERAKION_ORCHESTRATOR_MODEL,
  );

  // Every score is bound to the active churn definition (spec: ChurnDefinition).
  const engineFactory = async (): Promise<RiskEngine> => {
    const def = (await repos.settings.activeChurnDefinition()) ?? DEFAULT_CHURN_DEFINITIONS[0];
    return new RiskEngine({ churnDefinition: def });
  };

  const scoring = new ScoringApplicationService(engineFactory, repos.accounts, repos.signals, repos.scores, events);
  const services: AgentServices = {
    accounts: new AccountReaderService(repos.accounts, repos.scores),
    signals: new SignalReaderService(repos.signals),
    scoring,
    narratives: new NarrativeApplicationService(
      narrativeGenerator, repos.accounts, repos.signals, repos.scores, repos.narratives, events
    ),
    counterfactuals: new CounterfactualApplicationService(
      engineFactory, repos.accounts, repos.signals, repos.scores, repos.counterfactuals, events
    ),
    outreach: new OutreachApplicationService(
      outreachGenerator, repos.accounts, repos.scores, repos.narratives, repos.counterfactuals, repos.outreach, events
    ),
    tasks: new TaskApplicationService(repos.tasks, events),
    reports: new ReportWriterService(repos.reports),
    escalations: new EscalationApplicationService(repos.tasks, events, audit),
  };

  const ingestion = new IngestionService(repos.accounts, repos.signals, scoring, events);

  const registry = new PluginRegistry();
  const connectors = createBuiltinConnectors();
  const overrides=await repos.settings.get<Partial<Container["thresholds"]>>("thresholds",{});
  const thresholds={
    outreachRiskThreshold: overrides.outreachRiskThreshold ?? config.OUTREACH_RISK_THRESHOLD,
    criticalRiskThreshold: overrides.criticalRiskThreshold ?? config.CRITICAL_RISK_THRESHOLD,
  };
  const agents = createBuiltinAgents({
    get outreachRiskThreshold(){return thresholds.outreachRiskThreshold},
    get criticalRiskThreshold(){return thresholds.criticalRiskThreshold},
    briefingAccountLimit: 10,
    alreadyHandled: (accountId: string) => {
      const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
      return repos.tasks.existsCriticalForAccountSince(accountId, since);
    },
  });
  const report = loadPlugins(registry, [{ plugins: [...connectors, ...agents, aiProvider] }]);
  for (const failure of report.failed) {
    console.error(`Plugin "${failure.id}" failed to load: ${failure.error}`);
  }

  const runner = new AgentRunner(repos.agentRuns, audit, services, events, repos);
  const scheduler = new AgentScheduler(runner, events);
  if (config.SCHEDULER_ENABLED) {
    scheduler.register(agents, {
      "morning-briefing": config.MORNING_BRIEFING_CRON,
      "drift-monitor": config.DRIFT_MONITOR_CRON,
      "segment-health": config.SEGMENT_HEALTH_CRON,
      "qbr-prep": config.QBR_PREP_CRON,
      "anomaly-escalation": config.ANOMALY_POLL_CRON,
    });
  }

  const gateway = new ApprovalGateway(repos.approvalPolicies);
  const health = new ConnectorHealthService(google, repos.googleTokens, repos.integrations, repos.connectorHealth);

  const container: Container = {
    workspaceId,
    config,
    pool,
    events,
    registry,
    repos,
    audit,
    google,
    gateway,
    health,
    verakion: undefined as unknown as VerakionService, // back-filled below
    autopilot: new AutopilotService(repos.autopilotSettings, pool),
    services,
    ingestion,
    agents,
    thresholds,
    connectors,
    runner,
    scheduler,
  };
  container.verakion = new VerakionService(
    container,
    repos.chatThreads,
    repos.chatMessages,
    repos.agentMemory,
    repos.agentPlans,
    repos.agentExecutions,
    { useLLM: config.AI_PROVIDER === "anthropic" && !!config.ANTHROPIC_API_KEY },
  );
  container.verakion.briefingGenerator = briefingGenerator;
  return container;
}
