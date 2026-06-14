/**
 * Application layer: implementations of the core AgentServices interfaces.
 * Agents and HTTP routes both consume these — neither touches repositories
 * or providers directly, keeping domain boundaries audited and swappable.
 */
import {
  Account,
  AccountReader,
  Counterfactual,
  CounterfactualService,
  createEvent,
  Errors,
  EscalationService,
  EventBus,
  EventTypes,
  FollowUpTask,
  Narrative,
  NarrativeService,
  OutreachDraft,
  OutreachDraftService,
  ReportWriter,
  RiskScore,
  ScoringService,
  Signal,
  SignalReader,
  TaskDraftService,
  TaskPriority,
  getSignalType,
} from "@verakis/core";
import { computeCounterfactual, RiskEngine } from "@verakis/scoring";
import { NarrativeGenerator, OutreachGenerator } from "@verakis/ai";
import type { AuditSink, DriftReport, SegmentReport } from "@verakis/core";
import type { AccountRepository } from "../repositories/accounts";
import type { SignalRepository } from "../repositories/signals";
import type { RiskScoreRepository } from "../repositories/scores";
import type { CounterfactualRepository, NarrativeRepository, OutreachRepository } from "../repositories/ai-artifacts";
import type { TaskRepository } from "../repositories/tasks";
import type { ReportRepository } from "../repositories/reports";

export class AccountReaderService implements AccountReader {
  constructor(private accounts: AccountRepository, private scores: RiskScoreRepository) {}

  async list(filter?: { minScore?: number; limit?: number }): Promise<Account[]> {
    const all = await this.accounts.all();
    if (filter?.minScore === undefined) return all.slice(0, filter?.limit ?? all.length);
    const latest = await this.scores.allLatest();
    const byAccount = new Map(latest.map((s) => [s.accountId, s.score]));
    return all
      .filter((a) => (byAccount.get(a.id) ?? 0) >= (filter.minScore ?? 0))
      .slice(0, filter?.limit ?? all.length);
  }

  get(id: string): Promise<Account | null> {
    return this.accounts.get(id);
  }

  withUpcomingQbr(withinHours: number): Promise<Account[]> {
    return this.accounts.withUpcomingQbr(withinHours);
  }
}

export class SignalReaderService implements SignalReader {
  constructor(private signals: SignalRepository) {}
  latestForAccount(accountId: string): Promise<Signal[]> {
    return this.signals.latestForAccount(accountId);
  }
  historyForAccount(accountId: string, signalType: string, limit?: number): Promise<Signal[]> {
    return this.signals.historyForAccount(accountId, signalType, limit);
  }
}

export class ScoringApplicationService implements ScoringService {
  constructor(
    private engineFactory: () => Promise<RiskEngine>,
    private accounts: AccountRepository,
    private signals: SignalRepository,
    private scores: RiskScoreRepository,
    private events: EventBus
  ) {}

  latestScore(accountId: string): Promise<RiskScore | null> {
    return this.scores.latest(accountId);
  }

  scoreHistory(accountId: string, limit?: number): Promise<RiskScore[]> {
    return this.scores.history(accountId, limit);
  }

  allLatestScores(): Promise<RiskScore[]> {
    return this.scores.allLatest();
  }

  async recalculate(accountId: string): Promise<RiskScore> {
    const account = await this.accounts.get(accountId);
    if (!account) throw Errors.notFound("Account", accountId);
    const latestSignals = await this.signals.latestForAccount(accountId);
    if (latestSignals.length === 0) {
      throw Errors.validation("Account has no signals to score", { accountId });
    }
    const previousValues = await this.signals.previousValuesForAccount(accountId);
    const engine = await this.engineFactory();
    const computation = engine.calculate({ account, signals: latestSignals, previousValues });
    const saved = await this.scores.insert({ accountId, ...computation });
    await this.events.publish(
      createEvent(EventTypes.RiskScoreCalculated, {
        accountId,
        riskScoreId: saved.id,
        score: saved.score,
        category: saved.category,
      })
    );
    return saved;
  }
}

export class NarrativeApplicationService implements NarrativeService {
  constructor(
    private generator: NarrativeGenerator,
    private accounts: AccountRepository,
    private signals: SignalRepository,
    private scores: RiskScoreRepository,
    private narratives: NarrativeRepository,
    private events: EventBus
  ) {}

  async generate(accountId: string, riskScoreId: string): Promise<Narrative> {
    const account = await this.accounts.get(accountId);
    if (!account) throw Errors.notFound("Account", accountId);
    const score = await this.scores.latest(accountId);
    if (!score || score.id !== riskScoreId) {
      // Allow narrating any stored score, but the common path is the latest.
      const history = await this.scores.history(accountId, 100);
      const target = history.find((s) => s.id === riskScoreId);
      if (!target) throw Errors.notFound("RiskScore", riskScoreId);
      return this.persist(account, target);
    }
    return this.persist(account, score);
  }

  private async persist(account: Account, score: RiskScore): Promise<Narrative> {
    const previousValues = await this.signals.previousValuesForAccount(account.id);
    const result = await this.generator.generate({
      account,
      riskScore: {
        score: score.score,
        category: score.category,
        primaryRiskFactor: score.primaryRiskFactor,
        contributions: score.contributions,
      },
      previousValues,
    });
    const saved = await this.narratives.insert({
      accountId: account.id,
      riskScoreId: score.id,
      text: result.text,
      explanationConfidence: result.explanationConfidence,
      reasoningInputs: result.reasoningInputs,
      generatedBy: result.generatedBy,
    });
    await this.events.publish(
      createEvent(EventTypes.NarrativeGenerated, { accountId: account.id, narrativeId: saved.id })
    );
    return saved;
  }

  latest(accountId: string): Promise<Narrative | null> {
    return this.narratives.latest(accountId);
  }
}

export class CounterfactualApplicationService implements CounterfactualService {
  constructor(
    private engineFactory: () => Promise<RiskEngine>,
    private accounts: AccountRepository,
    private signals: SignalRepository,
    private scores: RiskScoreRepository,
    private counterfactuals: CounterfactualRepository,
    private events: EventBus
  ) {}

  async generate(accountId: string, riskScoreId: string): Promise<Counterfactual> {
    const account = await this.accounts.get(accountId);
    if (!account) throw Errors.notFound("Account", accountId);
    const latestSignals = await this.signals.latestForAccount(accountId);
    const previousValues = await this.signals.previousValuesForAccount(accountId);
    const engine = await this.engineFactory();
    const cf = computeCounterfactual(engine, { account, signals: latestSignals, previousValues });
    const saved = await this.counterfactuals.insert({
      accountId,
      riskScoreId,
      signalType: cf.signalType,
      currentState: cf.currentState,
      targetState: cf.targetState,
      currentValue: cf.currentValue,
      targetValue: cf.targetValue,
      projectedScore: cf.projectedScore,
      expectedImpact: cf.expectedImpact,
    });
    await this.events.publish(
      createEvent(EventTypes.CounterfactualGenerated, { accountId, counterfactualId: saved.id })
    );
    return saved;
  }

  latest(accountId: string): Promise<Counterfactual | null> {
    return this.counterfactuals.latest(accountId);
  }
}

export class OutreachApplicationService implements OutreachDraftService {
  constructor(
    private generator: OutreachGenerator,
    private accounts: AccountRepository,
    private scores: RiskScoreRepository,
    private narratives: NarrativeRepository,
    private counterfactuals: CounterfactualRepository,
    private outreach: OutreachRepository,
    private events: EventBus
  ) {}

  async generateDraft(accountId: string, riskScoreId: string): Promise<OutreachDraft> {
    const account = await this.accounts.get(accountId);
    if (!account) throw Errors.notFound("Account", accountId);
    const score = await this.scores.latest(accountId);
    if (!score) throw Errors.validation("Cannot draft outreach without a risk score", { accountId });
    const narrative = await this.narratives.latest(accountId);
    const cf = await this.counterfactuals.latest(accountId);
    const result = await this.generator.generate({
      account,
      riskScore: {
        score: score.score,
        category: score.category,
        primaryRiskFactor: score.primaryRiskFactor,
        contributions: score.contributions,
      },
      narrativeText: narrative?.text ?? "",
      counterfactual: cf
        ? { expectedImpact: cf.expectedImpact, currentState: cf.currentState, targetState: cf.targetState }
        : undefined,
    });
    const saved = await this.outreach.insert({
      accountId,
      riskScoreId,
      subject: result.subject,
      body: result.body,
      status: "draft",
      reasoningInputs: result.reasoningInputs,
      generatedBy: result.generatedBy,
    });
    await this.events.publish(createEvent(EventTypes.OutreachDrafted, { accountId, outreachId: saved.id }));
    return saved;
  }

  latest(accountId: string): Promise<OutreachDraft | null> {
    return this.outreach.latest(accountId);
  }
}

export class TaskApplicationService implements TaskDraftService {
  constructor(private tasks: TaskRepository, private events: EventBus) {}

  async create(input: {
    accountId: string;
    outreachId?: string | null;
    title: string;
    description: string;
    priority: TaskPriority;
    dueDate: string;
    suggestedOwner?: string | null;
  }): Promise<FollowUpTask> {
    const task = await this.tasks.insert(input);
    await this.events.publish(createEvent(EventTypes.TaskCreated, { accountId: input.accountId, taskId: task.id }));
    return task;
  }
}

export class ReportWriterService implements ReportWriter {
  constructor(private reports: ReportRepository) {}

  async saveSegmentReports(reports: Omit<SegmentReport, "id" | "generatedAt">[]): Promise<SegmentReport[]> {
    // Enrich with previous averages so deterioration is computed against history.
    const enriched: Omit<SegmentReport, "id" | "generatedAt">[] = [];
    for (const r of reports) {
      const prev = await this.reports.previousAvgForSegment(r.dimension, r.segmentValue);
      enriched.push({
        ...r,
        previousAvgRiskScore: prev,
        deteriorating: prev !== null ? r.avgRiskScore > prev + 2 : r.deteriorating,
      });
    }
    return this.reports.insertSegmentReports(enriched);
  }

  saveDriftReport(report: Omit<DriftReport, "id" | "generatedAt">): Promise<DriftReport> {
    return this.reports.insertDriftReport(report);
  }
}

/**
 * Escalations surface internally (audit + event + high-priority task).
 * They never contact the customer — outbound communication always passes
 * through the human-approved outreach flow.
 */
export class EscalationApplicationService implements EscalationService {
  constructor(private tasks: TaskRepository, private events: EventBus, private audit: AuditSink) {}

  async escalate(input: {
    accountId: string;
    reason: string;
    severity: "high" | "critical";
    context: Record<string, unknown>;
  }): Promise<void> {
    const due = new Date();
    due.setDate(due.getDate() + (input.severity === "critical" ? 1 : 2));
    await this.tasks.insert({
      accountId: input.accountId,
      title: `Escalation: ${input.reason}`,
      description: `Automated escalation.\nReason: ${input.reason}\nContext: ${JSON.stringify(input.context, null, 2)}`,
      priority: input.severity === "critical" ? "critical" : "high",
      dueDate: due.toISOString().slice(0, 10),
      crmSyncStatus: "pending",
    });
    await this.events.publish(createEvent(EventTypes.AnomalyEscalated, { ...input }));
    await this.audit.record({
      actorType: "agent",
      actorId: "anomaly-escalation",
      action: "escalation.raised",
      trigger: input.reason,
      accountId: input.accountId,
      inputs: input.context,
      outputs: { severity: input.severity },
      approvalDecision: "not_required",
      outcome: "success",
    });
  }
}

/** Resolve a signal's display label even for plugin-registered types. */
export function signalLabel(type: string): string {
  return getSignalType(type)?.label ?? type;
}
