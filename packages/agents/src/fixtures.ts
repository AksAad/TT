/**
 * In-memory AgentServices fixture for agent tests. Hand-rolled stubs only —
 * no mocking framework. Records every write so tests can assert side effects.
 */

import { classifyRisk, InMemoryEventBus } from "@verakis/core";
import type {
  Account,
  AgentContext,
  AgentServices,
  Counterfactual,
  DriftReport,
  FollowUpTask,
  Narrative,
  OutreachDraft,
  RiskScore,
  SegmentReport,
  Signal,
} from "@verakis/core";

export const NOW = new Date("2026-06-11T08:00:00.000Z");

let seq = 0;
const nextId = (prefix: string) => `${prefix}-${++seq}`;

export function makeAccount(overrides: Partial<Account> & { id: string }): Account {
  return {
    externalIds: {},
    name: overrides.id,
    industry: null,
    geography: null,
    planTier: null,
    contractSizeBand: null,
    mrr: 0,
    renewalDate: null,
    ownerUserId: null,
    championName: null,
    nextQbrDate: null,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ...overrides,
  };
}

export function makeScore(overrides: Partial<RiskScore> & { accountId: string; score: number }): RiskScore {
  return {
    id: nextId("score"),
    category: classifyRisk(overrides.score),
    primaryRiskFactor: "Feature Adoption",
    contributions: [],
    confidence: 80,
    confidenceBand: "high",
    churnDefinitionId: "cd-1",
    modelVersion: "1.0.0",
    calculatedAt: NOW.toISOString(),
    ...overrides,
  };
}

export function makeSignal(overrides: Partial<Signal> & { accountId: string; type: string; value: number }): Signal {
  return {
    id: nextId("signal"),
    source: "test",
    observedAt: NOW.toISOString(),
    ingestedAt: NOW.toISOString(),
    metadata: {},
    ...overrides,
  };
}

export interface FixtureData {
  accounts?: Account[];
  scores?: RiskScore[];
  /** accountId -> full score history (newest first not required). */
  scoreHistories?: Record<string, RiskScore[]>;
  /** accountId -> latest signal per type. */
  latestSignals?: Record<string, Signal[]>;
  /** accountId -> type -> history (newest first). */
  signalHistories?: Record<string, Record<string, Signal[]>>;
}

export interface FixtureCalls {
  narratives: Narrative[];
  counterfactuals: Counterfactual[];
  drafts: OutreachDraft[];
  tasks: FollowUpTask[];
  escalations: Array<{ accountId: string; reason: string; severity: string; context: Record<string, unknown> }>;
  segmentReports: SegmentReport[];
  driftReports: DriftReport[];
}

export function makeFakeServices(data: FixtureData = {}): { services: AgentServices; calls: FixtureCalls } {
  const accounts = data.accounts ?? [];
  const scores = data.scores ?? [];
  const calls: FixtureCalls = {
    narratives: [],
    counterfactuals: [],
    drafts: [],
    tasks: [],
    escalations: [],
    segmentReports: [],
    driftReports: [],
  };

  const services: AgentServices = {
    accounts: {
      list: async (filter) => {
        let result = [...accounts];
        if (filter?.limit !== undefined) result = result.slice(0, filter.limit);
        return result;
      },
      get: async (id) => accounts.find((a) => a.id === id) ?? null,
      withUpcomingQbr: async (withinHours) =>
        accounts.filter((a) => {
          if (!a.nextQbrDate) return false;
          const delta = new Date(a.nextQbrDate).getTime() - NOW.getTime();
          return delta >= 0 && delta <= withinHours * 60 * 60 * 1000;
        }),
    },
    signals: {
      latestForAccount: async (accountId) => data.latestSignals?.[accountId] ?? [],
      historyForAccount: async (accountId, type, limit) => {
        const history = data.signalHistories?.[accountId]?.[type] ?? [];
        return limit !== undefined ? history.slice(0, limit) : history;
      },
    },
    scoring: {
      latestScore: async (accountId) => scores.find((s) => s.accountId === accountId) ?? null,
      scoreHistory: async (accountId, limit) => {
        const history = data.scoreHistories?.[accountId] ?? scores.filter((s) => s.accountId === accountId);
        return limit !== undefined ? history.slice(0, limit) : history;
      },
      recalculate: async (accountId) => {
        const latest = scores.find((s) => s.accountId === accountId);
        if (!latest) throw new Error(`no score for ${accountId}`);
        return latest;
      },
      allLatestScores: async () => [...scores],
    },
    narratives: {
      generate: async (accountId, riskScoreId) => {
        const narrative: Narrative = {
          id: nextId("narrative"),
          accountId,
          riskScoreId,
          text: `Narrative for ${accountId}`,
          explanationConfidence: 75,
          reasoningInputs: {},
          generatedBy: "test-provider",
          createdAt: NOW.toISOString(),
        };
        calls.narratives.push(narrative);
        return narrative;
      },
      latest: async (accountId) => [...calls.narratives].reverse().find((n) => n.accountId === accountId) ?? null,
    },
    counterfactuals: {
      generate: async (accountId, riskScoreId) => {
        const cf: Counterfactual = {
          id: nextId("cf"),
          accountId,
          riskScoreId,
          signalType: "feature_adoption_pct",
          currentState: "low adoption",
          targetState: "healthy adoption",
          currentValue: 20,
          targetValue: 60,
          projectedScore: 45,
          expectedImpact: "Raising adoption to 60% is expected to reduce risk materially.",
          createdAt: NOW.toISOString(),
        };
        calls.counterfactuals.push(cf);
        return cf;
      },
      latest: async (accountId) => [...calls.counterfactuals].reverse().find((c) => c.accountId === accountId) ?? null,
    },
    outreach: {
      generateDraft: async (accountId, riskScoreId) => {
        const draft: OutreachDraft = {
          id: nextId("draft"),
          accountId,
          riskScoreId,
          subject: `Check-in with ${accountId}`,
          body: "Draft body",
          status: "draft",
          reasoningInputs: {},
          generatedBy: "test-provider",
          approvedBy: null,
          approvedAt: null,
          createdAt: NOW.toISOString(),
          updatedAt: NOW.toISOString(),
        };
        calls.drafts.push(draft);
        return draft;
      },
      latest: async (accountId) => [...calls.drafts].reverse().find((d) => d.accountId === accountId) ?? null,
    },
    tasks: {
      create: async (input) => {
        const task: FollowUpTask = {
          id: nextId("task"),
          accountId: input.accountId,
          outreachId: input.outreachId ?? null,
          title: input.title,
          description: input.description,
          priority: input.priority,
          status: "open",
          dueDate: input.dueDate,
          suggestedOwner: input.suggestedOwner ?? null,
          crmSyncStatus: "pending",
          crmExternalId: null,
          createdAt: NOW.toISOString(),
          updatedAt: NOW.toISOString(),
        };
        calls.tasks.push(task);
        return task;
      },
    },
    reports: {
      saveSegmentReports: async (reports) => {
        const saved = reports.map((r) => ({ ...r, id: nextId("segment"), generatedAt: NOW.toISOString() }));
        calls.segmentReports.push(...saved);
        return saved;
      },
      saveDriftReport: async (report) => {
        const saved = { ...report, id: nextId("drift"), generatedAt: NOW.toISOString() };
        calls.driftReports.push(saved);
        return saved;
      },
    },
    escalations: {
      escalate: async (input) => {
        calls.escalations.push(input);
      },
    },
  };

  return { services, calls };
}

export function makeCtx(services: AgentServices, overrides: Partial<AgentContext> = {}): AgentContext {
  return {
    trigger: "schedule",
    triggeredBy: "scheduler",
    params: {},
    events: new InMemoryEventBus(),
    services,
    now: () => NOW,
    ...overrides,
  };
}
