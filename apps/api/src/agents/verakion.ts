/**
 * Verakion — the stateful CSM orchestration service.
 *
 *   landingSnapshot(userId)
 *     - Returns greeting + portfolio counts + pending plans + threads + a set
 *       of dynamic suggestion chips. The greeting comes from the injected
 *       BriefingGenerator (LLM-backed, failover-aware). If the generator is
 *       absent (tests, degraded mode) the deterministic builder still
 *       produces a multi-section briefing that names the top at-risk
 *       account(s).
 *
 *   approvePlan(userId, planId)
 *     - Resolves the plan, runs the tool's execute(), writes
 *       agent_executions, updates plan.status, appends a "tool" message to
 *       the thread, emits an audit row with correlationId = plan.id.
 *
 *   rejectPlan(userId, planId, reason)
 *     - Marks the plan rejected; never executes.
 *
 * History note:
 *   - The legacy regex-based chat() / ruleBased() router was removed. The
 *     SSE stream at `POST /api/v1/verakion/stream` is the single chat
 *     surface, which routes through the LLM orchestrator + subagents.
 *
 * Memory:
 *   - Approvals are summarised into agent_memory(kind=approval) so the
 *     agent can refer to "you approved a similar email for Acme yesterday"
 *     in subsequent turns.
 */
import type { Container } from "../container";
import {
  AgentExecutionRepository,
  AgentMemoryRepository,
  AgentPlanRepository,
  ChatMessageRepository,
  ChatThreadRepository,
  type AgentPlan,
} from "../repositories/verakion";
import { TOOL_REGISTRY, type VerakionContext } from "./verakion-tools";
import { BriefingGenerator, type BriefingSessionDigest, type BriefingTopAccount } from "@verakis/ai";
import { computeImpact } from "../services/impact-score";
import { computeDigest, type SessionDigest } from "../services/session-digest";

export interface VerakionConfig {
  /** When true the agent will attempt to use the AI provider for routing. */
  useLLM: boolean;
}

export interface LandingSuggestion {
  label: string;
  prompt: string;
}

export interface LandingSnapshot {
  greeting: string;
  /** Where the greeting came from: live LLM brief or local deterministic fallback. */
  source: "llm" | "deterministic";
  /** ISO YYYY-MM-DD for the day the greeting is anchored to. */
  date: string;
  dayOfWeek: string;
  timeOfDay: "morning" | "afternoon" | "evening";
  /** Holidays / fiscal markers relevant to `date`. May be empty. */
  holidays: string[];
  counts: {
    atRiskAccounts: number;
    mrrAtRisk: number;
    pendingOutreach: number;
    pendingCalls: number;
    pendingEscalations: number;
  };
  pendingPlans: AgentPlan[];
  threads: Array<{ id: string; title: string; summary: string | null; updatedAt: string }>;
  /**
   * Dynamic suggestion chips for the landing page. Derived from the actual
   * at-risk accounts so they read like "Brief me on Acme Robotics" rather
   * than generic placeholders.
   */
  suggestions: LandingSuggestion[];
  /**
   * What changed since the user's previous session. null on first-ever login
   * (no prior anchor) so the FE can suppress the panel entirely.
   */
  sinceLastSession: SessionDigest | null;
}

export class VerakionService {
  /**
   * Set by the container after construction. Allows the landing snapshot to
   * produce a tailored LLM-driven opener instead of a static template.
   * Optional so unit tests don't have to wire up a full provider.
   */
  briefingGenerator: BriefingGenerator | null = null;

  constructor(
    private c: Container,
    private threads: ChatThreadRepository,
    private messages: ChatMessageRepository,
    private memory: AgentMemoryRepository,
    private plans: AgentPlanRepository,
    private executions: AgentExecutionRepository,
    private cfg: VerakionConfig,
  ) {}

  // ----- landing snapshot --------------------------------------------------

  async landingSnapshot(userId: string): Promise<LandingSnapshot> {
    const user = await this.c.repos.users.get(userId);
    const userName = user?.name ?? null;
    const now = new Date();
    const hour = now.getHours();
    const tod: "morning" | "afternoon" | "evening" =
      hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening";

    // Anchor for "what changed since last session". Captured BEFORE we restamp
    // it at the end of this method. NULL on first-ever login.
    const lastBriefedAt = user?.lastBriefedAt ?? null;

    const [latestScores, accounts, proposals, openTasks, pending, threadList, executedPlans, digest] =
      await Promise.all([
        this.c.repos.scores.allLatest(),
        this.c.repos.accounts.all(),
        this.c.repos.proposals.listActive(200),
        this.c.repos.tasks.list({ status: "open" }),
        this.plans.listForUser(userId, "proposed", 10),
        this.threads.list(userId),
        // Completed operator actions (autonomous + approved) — used for the
        // "Already prepared" specifics (drafts prepared, tasks created).
        this.plans.listForUser(userId, "executed", 100),
        computeDigest(this.c, userId, lastBriefedAt),
      ]);
    const accountById = new Map(accounts.map((a) => [a.id, a]));

    // Build a fully-enriched at-risk set with impact score so we can rank
    // recommendations by risk x MRR x renewal proximity rather than risk alone.
    type EnrichedRisk = BriefingTopAccount & { accountId: string };
    const enriched: EnrichedRisk[] = [];
    let atRisk = 0;
    let mrrAtRisk = 0;
    for (const s of latestScores) {
      if (s.score < 40) continue;
      atRisk += 1;
      const acct = accountById.get(s.accountId);
      const mrr = Number(acct?.mrr ?? 0);
      mrrAtRisk += mrr;
      const impact = computeImpact({
        riskScore: s.score,
        mrr,
        renewalDate: acct?.renewalDate ?? null,
        now,
      });
      enriched.push({
        accountId: s.accountId,
        name: acct?.name ?? "Unknown account",
        score: s.score,
        primaryRiskFactor: s.primaryRiskFactor,
        mrr,
        renewalDate: acct?.renewalDate ?? null,
        daysToRenewal: impact.components.daysToRenewal,
        impactScore: impact.score,
      });
    }
    enriched.sort((a, b) => (b.impactScore ?? 0) - (a.impactScore ?? 0));
    const topAccounts: BriefingTopAccount[] = enriched.slice(0, 4).map((e) => ({
      name: e.name,
      score: e.score,
      primaryRiskFactor: e.primaryRiskFactor,
      mrr: e.mrr,
      renewalDate: e.renewalDate,
      daysToRenewal: e.daysToRenewal,
      impactScore: e.impactScore,
    }));

    const escalations = openTasks.filter((t) => t.priority === "critical");
    const pendingOutreach = proposals.filter((p) => p.kind === "outreach.send_email").length;
    const pendingCalls = proposals.filter((p) => p.kind === "schedule.book_call").length;

    // Actual specifics Verakion has staged for this user — drives the
    // "Already prepared" section with real numbers rather than pending counts.
    const draftsPrepared = executedPlans.filter((p) => p.toolName === "generate_outreach").length;
    const tasksCreated = executedPlans.filter((p) => p.toolName === "create_task").length;
    const upcoming = await this.c.repos.scheduledCalls
      .listUpcomingForUser(userId, now.toISOString(), 5)
      .catch(() => []);
    const scheduledCallTimes = upcoming.map((call) => {
      const acct = accountById.get(call.accountId);
      const when = new Date(call.startTime).toLocaleString(undefined, {
        weekday: "short",
        hour: "numeric",
        minute: "2-digit",
      });
      return acct ? `${when} with ${acct.name}` : when;
    });
    const prepared = {
      draftsPrepared,
      tasksCreated,
      scheduledCalls: scheduledCallTimes,
    };

    // Convert the rich SessionDigest into the lean BriefingSessionDigest the
    // generator consumes (it must not depend on the API service type).
    const briefingDigest: BriefingSessionDigest | undefined = digest.hasActivity
      ? {
          mrrDelta: digest.mrrDelta,
          newRisks: digest.newRisks.map((r) => ({ name: r.name, currentScore: r.currentScore, mrr: r.mrr })),
          improved: digest.improved.map((r) => ({ name: r.name, currentScore: r.currentScore, delta: r.delta })),
          actionsTaken: digest.actionsTaken.map((a) => ({ kind: a.kind, title: a.title })),
          hasActivity: digest.hasActivity,
        }
      : undefined;

    // LLM-tailored opener. Fall back to a concrete deterministic briefing
    // that still names the top at-risk accounts.
    let greeting: string;
    let source: "llm" | "deterministic";
    let date: string;
    let dayOfWeek: string;
    let holidays: string[];
    if (this.briefingGenerator) {
      const brief = await this.briefingGenerator.generate({
        userName,
        timeOfDay: tod,
        atRiskCount: atRisk,
        mrrAtRisk,
        pendingOutreach,
        pendingCalls,
        pendingEscalations: escalations.length,
        topAccounts,
        prepared,
        digest: briefingDigest,
        now: now.toISOString(),
      });
      greeting = brief.text;
      source = brief.source;
      date = brief.date;
      dayOfWeek = brief.dayOfWeek;
      holidays = brief.holidays;
    } else {
      // Tests / minimal deploys: use the deterministic builder via a
      // throwaway BriefingGenerator-equivalent path. We can't import the
      // builder from @verakis/ai without forcing the container to wire one,
      // so we inline a minimal renderer matching the same shape.
      const { dayOfWeek: dow, monthDay, iso, holidays: hols } = describeLocalDate(now);
      const first = (userName ?? "").trim().split(/\s+/)[0] || "there";
      greeting = `Good ${tod}, ${first}. It's ${dow}, ${monthDay}.${
        atRisk === 0
          ? "\n\nYour portfolio is quiet today — no accounts above the risk threshold."
          : `\n\n${atRisk} accounts need attention; ${formatMRR(mrrAtRisk)} MRR exposed.${
              topAccounts[0]
                ? `\n\nTop priority: ${topAccounts[0].name} (risk ${topAccounts[0].score}${
                    topAccounts[0].mrr ? `, ${formatMRR(topAccounts[0].mrr)} MRR` : ""
                  }).`
                : ""
            }`
      }`;
      source = "deterministic";
      date = iso;
      dayOfWeek = dow;
      holidays = hols;
    }

    const suggestions = buildLandingSuggestions({
      atRiskCount: atRisk,
      topAccounts,
      pendingOutreach,
      pendingCalls,
      pendingEscalations: escalations.length,
    });

    // Re-anchor the "since last session" marker now that the snapshot is built.
    // Best-effort — a failed stamp must not break the landing page; the worst
    // case is the next digest covers a slightly longer window. Skipped silently
    // on failure so the snapshot still returns.
    await this.c.repos.users.markBriefed(userId, now).catch(() => undefined);

    return {
      greeting,
      source,
      date,
      dayOfWeek,
      timeOfDay: tod,
      holidays,
      counts: {
        atRiskAccounts: atRisk,
        mrrAtRisk,
        pendingOutreach,
        pendingCalls,
        pendingEscalations: escalations.length,
      },
      pendingPlans: pending,
      threads: threadList.slice(0, 8).map((t) => ({
        id: t.id,
        title: t.title,
        summary: (t as { summary?: string | null }).summary ?? null,
        updatedAt: t.updatedAt,
      })),
      suggestions,
      // First-ever login has a null anchor → suppress the panel.
      sinceLastSession: lastBriefedAt ? digest : null,
    };
  }

  // ----- approval / execution ---------------------------------------------

  async approvePlan(userId: string, planId: string, reason?: string): Promise<{ plan: AgentPlan; result: Record<string, unknown> }> {
    const plan = await this.plans.get(planId);
    if (!plan || plan.userId !== userId) throw new Error("Plan not found.");
    if (plan.status !== "proposed") throw new Error(`Plan already ${plan.status}.`);

    const tool = TOOL_REGISTRY.get(plan.toolName);
    if (!tool) throw new Error(`Tool ${plan.toolName} is no longer registered.`);

    const claimed=await this.plans.setStatus(planId, "executing", { decidedBy: userId, decisionReason: reason ?? "approved" });
    if(!claimed) throw new Error("Plan already decided.");
    const started = Date.now();
    try {
      const ctx: VerakionContext = { c: this.c, userId, threadId: plan.threadId, approvedByUser: true };
      const result = await tool.execute(ctx, plan.arguments);
      const updated = await this.plans.setStatus(planId, "executed", { decidedBy: userId });
      await this.executions.record({
        planId,
        status: "executed",
        result,
        error: null,
        durationMs: Date.now() - started,
        attempt: 1,
      });

      // Append the tool result as a "tool" message so the conversation
      // contains the execution outcome.
      await this.messages.insert({
        threadId: plan.threadId,
        role: "tool",
        content: `Executed ${plan.toolName}: ${JSON.stringify(result)}`,
        toolCalls: [{ toolName: plan.toolName, arguments: plan.arguments, planId }],
        planId,
      });

      await this.c.audit.record({
        actorType: "user",
        actorId: userId,
        action: `verakion.plan.executed.${plan.toolName}`,
        trigger: "verakion",
        accountId: (plan.arguments.accountId as string | undefined) ?? null,
        inputs: plan.arguments,
        outputs: result,
        approvalDecision: "approved",
        outcome: "success",
        correlationId: planId,
      });

      // Memory: remember the approval for similar suggestions in future.
      await this.memory.upsert(
        userId,
        "approval",
        `${plan.toolName}:${plan.arguments.accountId ?? "global"}`,
        { lastApprovedAt: new Date().toISOString(), preview: plan.preview.slice(0, 200) },
        { sourceThreadId: plan.threadId },
      );

      // Touch cfg so TypeScript doesn't complain about an unused field
      // (cfg.useLLM remains a forward-looking knob for the next phase).
      void this.cfg;

      return { plan: updated!, result };
    } catch (err) {
      const msg = (err as Error).message;
      await this.plans.setStatus(planId, "failed", { decidedBy: userId, decisionReason: msg });
      await this.executions.record({
        planId,
        status: "failed",
        result: {},
        error: msg,
        durationMs: Date.now() - started,
        attempt: 1,
      });
      await this.c.audit.record({
        actorType: "user",
        actorId: userId,
        action: `verakion.plan.failed.${plan.toolName}`,
        trigger: "verakion",
        accountId: (plan.arguments.accountId as string | undefined) ?? null,
        inputs: plan.arguments,
        outputs: { error: msg },
        approvalDecision: "approved",
        outcome: "failure",
        correlationId: planId,
      });
      throw err;
    }
  }

  async rejectPlan(userId: string, planId: string, reason: string): Promise<AgentPlan> {
    const plan = await this.plans.get(planId);
    if (!plan || plan.userId !== userId) throw new Error("Plan not found.");
    const updated = await this.plans.setStatus(planId, "rejected", { decidedBy: userId, decisionReason: reason });
    if (!updated) throw new Error("Reject failed.");
    await this.c.audit.record({
      actorType: "user",
      actorId: userId,
      action: `verakion.plan.rejected.${plan.toolName}`,
      trigger: "verakion",
      accountId: (plan.arguments.accountId as string | undefined) ?? null,
      inputs: plan.arguments,
      outputs: { reason },
      approvalDecision: "rejected",
      outcome: "success",
      correlationId: planId,
    });
    return updated;
  }
}

/**
 * Dynamic suggestion chips for the landing page. Derived from the actual
 * at-risk accounts so the chips read like the user's portfolio rather than
 * mail-merge.
 */
export function buildLandingSuggestions(input: {
  atRiskCount: number;
  topAccounts: BriefingTopAccount[];
  pendingOutreach: number;
  pendingCalls: number;
  pendingEscalations: number;
}): LandingSuggestion[] {
  const suggestions: LandingSuggestion[] = [];
  const top1 = input.topAccounts[0];
  const top2 = input.topAccounts[1];
  const top3 = input.topAccounts[2];

  if (top1) {
    suggestions.push({
      label: `Brief me on ${top1.name}`,
      prompt: `Summarise ${top1.name}'s risk and what to do next.`,
    });
  }
  if (input.atRiskCount >= 3 && input.topAccounts.length >= 3) {
    suggestions.push({
      label: "Draft outreach to top 3 at-risk",
      prompt: "Draft outreach emails for the three highest-impact at-risk accounts.",
    });
  }
  if (top2) {
    suggestions.push({
      label: `Schedule a QBR with ${top2.name}`,
      prompt: `Schedule a 30-min QBR with ${top2.name} this week — assume Tuesday 10am if no time is given.`,
    });
  }
  // Surface a "why is X in red" chip for the highest-scoring red-band account
  // when it isn't already top1, otherwise reword to keep variety.
  const red = input.topAccounts.find((a) => a.score >= 71) ?? top1;
  if (red) {
    suggestions.push({
      label: `Why is ${red.name} in red?`,
      prompt: `What's driving ${red.name}'s risk score? Walk me through the evidence.`,
    });
  }
  if (top3) {
    suggestions.push({
      label: `Create a follow-up task on ${top3.name}`,
      prompt: `Create a follow-up task on ${top3.name} for later this week.`,
    });
  }
  if (input.pendingOutreach + input.pendingCalls + input.pendingEscalations > 0) {
    suggestions.push({
      label: "Show my pending approvals",
      prompt: "What plans are awaiting my approval right now?",
    });
  }
  // Always include a "what's on my plate" catch-all so an empty portfolio
  // still has something useful.
  suggestions.push({
    label: "Brief me on today",
    prompt: "Give me the executive briefing on my portfolio for today.",
  });
  // De-dupe by label, cap at 6.
  const seen = new Set<string>();
  const unique = suggestions.filter((s) => {
    if (seen.has(s.label)) return false;
    seen.add(s.label);
    return true;
  });
  return unique.slice(0, 6);
}

// Local fallback used when the BriefingGenerator is not injected (tests).
// Mirrors the shape produced by @verakis/ai's describeDate without forcing
// the import.
function describeLocalDate(d: Date): {
  iso: string;
  dayOfWeek: string;
  monthDay: string;
  holidays: string[];
} {
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const months = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];
  const iso = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  return {
    iso,
    dayOfWeek: days[d.getDay()],
    monthDay: `${months[d.getMonth()]} ${d.getDate()}`,
    holidays: [],
  };
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function formatMRR(mrr: number): string {
  if (!Number.isFinite(mrr) || mrr <= 0) return "$0";
  if (mrr >= 1_000_000) return `$${(mrr / 1_000_000).toFixed(1)}M`;
  if (mrr >= 1_000) return `$${Math.round(mrr / 1_000)}K`;
  return `$${Math.round(mrr)}`;
}
