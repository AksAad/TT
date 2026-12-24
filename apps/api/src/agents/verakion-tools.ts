/**
 * Verakion tool registry.
 *
 * Each tool is a small interface around an existing domain service. Tools
 * produce two outputs:
 *
 *   plan(ctx, args)    — non-side-effecting. Returns the human-readable
 *                        preview + structured rationale that becomes the
 *                        agent_plans row. Approval may or may not be required
 *                        depending on `requiresApproval` below.
 *
 *   execute(ctx, plan) — side-effecting. Invoked either after the plan is
 *                        approved (requiresApproval = true) OR immediately in
 *                        the agent loop (requiresApproval = false). Returns
 *                        the result that becomes the agent_executions row.
 *
 * Approval contract:
 *   The `requiresApproval` field is the single source of truth for whether a
 *   tool requires human approval before its execute() runs.
 *
 *     requiresApproval: true  — destructive or externally-visible side effects
 *                               (send_email_directly, modify_settings,
 *                               disconnect_connector, delete_account, etc).
 *                               Loop creates an agent_plans row with status
 *                               'proposed' and STOPS. Human Approve/Reject
 *                               required.
 *
 *     requiresApproval: false — safe actions the user explicitly instructed
 *                               (generate_outreach creates a DRAFT only,
 *                               schedule_call checks booking policies,
 *                               create_task is internal). Loop persists an
 *                               agent_plans row with status 'autonomous',
 *                               executes immediately, records execution +
 *                               audit, and surfaces the result links inline.
 *
 *   NEW TOOLS DEFAULT TO requiresApproval = true. To downgrade, the tool
 *   author must affirmatively demonstrate that the action is reversible,
 *   internal, or otherwise safe to run on the user's instruction.
 *
 * Tools never call each other. The agent orchestrates them.
 */
import { z } from "zod";
import type { Container } from "../container";
import { computeImpact } from "../services/impact-score";
import { requireAgent, toolOwners } from "./permissions";

export interface VerakionContext {
  c: Container;
  userId: string;
  threadId: string;
  approvedByUser?: boolean;
  delegateId?: string;
}

export interface PlanProposal {
  needsReview?: boolean;
  preview: string;
  rationale: string;
  /** Reserved field — confidence is intentionally not surfaced; always 0. */
  confidence: number;
  supporting: string[];
  expectedImpact?: Record<string, unknown>;
  arguments: Record<string, unknown>;
}

/** Standard shape returned by execute() so the agent loop can surface links. */
export interface ToolExecutionResult {
  /** Tool-specific payload (ids, statuses, etc). */
  [key: string]: unknown;
  /** Deep-links the SPA can render as a card. Optional but strongly preferred. */
  links?: Record<string, string | null>;
}

export interface VerakionTool {
  name: string;
  description: string;
  /**
   * Whether human approval is required before execute() may run. See module
   * header for the contract. Default for new tools MUST be true; downgrade is
   * an explicit decision.
   */
  requiresApproval: boolean;
  /** Optional JSON Schema describing the tool's argument shape (for LLM use). */
  inputSchema?: Record<string, unknown>;
  /** Build a plan from natural-language-derived args; no DB writes. */
  plan(ctx: VerakionContext, args: Record<string, unknown>): Promise<PlanProposal>;
  /** Execute the approved plan; returns the tool result. */
  execute(ctx: VerakionContext, args: Record<string, unknown>): Promise<ToolExecutionResult>;
}

// ---------------------------------------------------------------------------
// Tool: list_at_risk_accounts — read-only summary. plan === execute.
// ---------------------------------------------------------------------------
const listAtRiskAccounts: VerakionTool = {
  name: "list_at_risk_accounts",
  description: "Show accounts currently at amber/red risk with MRR + renewal info.",
  requiresApproval: true, // read-only path does not invoke this; loop short-circuits

  async plan(ctx) {
    const [accounts, scores] = await Promise.all([ctx.c.repos.accounts.all(), ctx.c.repos.scores.allLatest()]);
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const enriched = scores.flatMap(({ accountId, score }) => {
      const a = byId.get(accountId);
      return a && score >= 40 ? [{ name: a.name, score, mrr: Number(a.mrr ?? 0), renewal: a.renewalDate }] : [];
    });
    enriched.sort((a, b) => b.score - a.score);
    const totalMrr = enriched.reduce((sum, e) => sum + e.mrr, 0);
    const lines = enriched
      .slice(0, 12)
      .map(
        (e) =>
          `- ${e.name} — risk ${e.score}, ${formatCurrency(e.mrr)} MRR${e.renewal ? `, renews ${formatDate(e.renewal)}` : ""}`,
      )
      .join("\n");
    return {
      preview:
        `${enriched.length} accounts at amber/red risk (${formatCurrency(totalMrr)} MRR exposed).\n\n` + lines,
      rationale: "Read-only summary; no side effects.",
      confidence: 0,
      supporting: enriched.map((e) => e.name),
      arguments: {},
    };
  },

  async execute(ctx) {
    const result = await this.plan(ctx, {});
    return { summary: result.preview, count: result.supporting.length };
  },
};

// ---------------------------------------------------------------------------
// Tool: summarize_account — pull together risk, narrative, signals, history.
// ---------------------------------------------------------------------------
const summarizeAccount: VerakionTool = {
  name: "summarize_account",
  description: "Summarize an account: risk, primary driver, top signals, recent actions.",
  requiresApproval: true, // read-only; loop short-circuits via readOnlyTools()

  async plan(ctx, args) {
    const id = String(args.accountId ?? "");
    const a = await findAccount(ctx, id, args.accountName as string | undefined);
    if (!a) {
      return {
        preview: `I couldn't find an account matching "${args.accountName ?? args.accountId}".`,
        rationale: "Unknown account.",
        confidence: 0,
        supporting: [],
        arguments: args,
      };
    }
    const [risk, narrative, signals, tasks] = await Promise.all([
      ctx.c.repos.scores.latest(a.id),
      ctx.c.repos.narratives.latest(a.id),
      ctx.c.repos.signals.latestForAccount(a.id),
      ctx.c.repos.tasks.list({ accountId: a.id, status: "open" }),
    ]);
    const impact = risk
      ? computeImpact({
          riskScore: risk.score,
          mrr: Number(a.mrr ?? 0),
          renewalDate: a.renewalDate,
        })
      : null;
    const lines: string[] = [];
    lines.push(
      `**${a.name}** — ${formatCurrency(Number(a.mrr ?? 0))} MRR${a.renewalDate ? `, renews ${formatDate(a.renewalDate)}` : ""}`,
    );
    if (risk)
      lines.push(`Risk **${risk.score}** (${risk.category}). Primary driver: ${risk.primaryRiskFactor}.`);
    if (impact) lines.push(`Impact score: ${impact.score.toFixed(1)}.`);
    if (narrative) lines.push(`\n${narrative.text}`);
    if (signals.length > 0) {
      lines.push(`\nTop signals:`);
      for (const s of signals.slice(0, 5)) {
        lines.push(`- ${s.type}: ${formatSignalValue(s.type, s.value)}`);
      }
    }
    if (tasks.length > 0) lines.push(`\n${tasks.length} open task(s).`);
    return {
      preview: lines.join("\n"),
      rationale: "Account snapshot.",
      confidence: 0,
      supporting: [a.name],
      arguments: { accountId: a.id },
    };
  },

  async execute(ctx, args) {
    const r = await this.plan(ctx, args);
    return { summary: r.preview };
  },
};

// ---------------------------------------------------------------------------
// Tool: generate_outreach — drafts an outreach the CSM owns. Auto-executes.
// ---------------------------------------------------------------------------
// Why auto-execute: a draft is never sent. It lives in the Verakis store and
// (optionally) is mirrored as a Gmail DRAFT in the user's own mailbox; the
// user retains the choice to send via Gmail's compose UI. There is nothing
// customer-visible to undo, so a second approval click is dead weight.
const generateOutreach: VerakionTool = {
  name: "generate_outreach",
  description: "Draft an outreach email tailored to an account's churn signals (saved as a draft only — never sent).",
  requiresApproval: false,

  async plan(ctx, args) {
    const a = await findAccount(ctx, args.accountId as string, args.accountName as string | undefined);
    if (!a) throw new Error("Specify one matching account before executing this action.");
    const risk = await ctx.c.repos.scores.latest(a.id);
    // Whether the user wants the draft pushed to Gmail (still NOT sent — a Gmail
    // DRAFT only). Defaults false: an in-app draft is always created; the Gmail
    // mirror is opt-in via the LLM passing pushToGmail/draftInGmail.
    const pushToGmail = Boolean(args.pushToGmail ?? args.draftInGmail ?? false);
    const why = buildWhyThisAccount(a, risk);
    return {
      preview: `Drafting a tailored outreach for **${a.name}**${risk ? ` (risk ${risk.score}, ${risk.primaryRiskFactor})` : ""}. The draft is saved in Verakis and never sent until you deliver it.`,
      rationale: risk
        ? `Account is at ${risk.category} risk driven by ${risk.primaryRiskFactor}.`
        : "Generate a generic check-in.",
      confidence: 0,
      supporting: [a.name, risk?.primaryRiskFactor ?? "no-risk-score"],
      expectedImpact: { metric: "risk_score_delta", estimate: -5, basis: "heuristic", why },
      arguments: { accountId: a.id, pushToGmail, recipient: args.recipient },
    };
  },

  async execute(ctx, args) {
    const accountId = String(args.accountId);
    const account = await ctx.c.repos.accounts.get(accountId);
    if (!account) throw new Error("Account vanished between plan and execute.");
    const risk = await ctx.c.repos.scores.latest(accountId);
    if (!risk) throw new Error("Account has no risk score yet; recalculate first.");
    const draft = await ctx.c.services.outreach.generateDraft(accountId, risk.id);
    const why = buildWhyThisAccount(account, risk);

    const links: Record<string, string | null> = {
      inAppDraft: `/accounts/${accountId}`,
      account: `/accounts/${accountId}`,
    };

    // Optional Gmail mirror: ONLY a DRAFT, never a send. Created only when the
    // user asked to draft-in-Gmail AND Google is connected. A failure here is
    // non-fatal — the in-app draft already exists, so we degrade with a note.
    let note: string | null = null;
    const pushToGmail = Boolean(args.pushToGmail ?? args.draftInGmail ?? false);
    if (pushToGmail) {
      const google = await ctx.c.google.status(ctx.userId);
      if (google.connected && google.email) {
        try {
          const accessToken = await ctx.c.google.getAccessToken(ctx.userId);
          const { createGmailDraft } = await import("../integrations/google.js");
          const recipient = z.string().email().safeParse(args.recipient);
          if (!recipient.success) throw new Error("Provide a valid recipient address to mirror this draft");
          const gmail = await createGmailDraft(
            accessToken,
            google.email,
            recipient.data,
            draft.subject,
            draft.body,
            ctx.c.config.AI_EMAIL_SIGNATURE,
          );
          links.draftInGmail = gmail.openUrl;
        } catch (err) {
          note = `In-app draft created; Gmail draft mirror failed (${(err as Error).message}). The draft is safe in Verakis.`;
        }
      } else {
        note = "In-app draft created. Google is not connected, so no Gmail draft was mirrored — connect Google in Settings to enable that.";
      }
    }

    return {
      outreachId: draft.id,
      subject: draft.subject,
      body: draft.body,
      status: draft.status,
      accountId,
      reasoning: why,
      note,
      links,
    };
  },
};

// ---------------------------------------------------------------------------
// Tool: create_task — create a follow-up task on an account. Auto-executes.
// ---------------------------------------------------------------------------
// Why auto-execute: tasks are internal to the CS team; no customer-visible
// side effect. The user instructed us to track follow-up; making them click
// Approve to track their own request adds friction without safety value.
const createTask: VerakionTool = {
  name: "create_task",
  description: "Create a follow-up task on an account with a title and due date (internal — no customer-visible effect).",
  requiresApproval: false,

  async plan(ctx, args) {
    const a = await findAccount(ctx, args.accountId as string, args.accountName as string | undefined);
    if (!a) throw new Error("Specify one matching account before executing this action.");
    const title = z.string().trim().min(1).max(250).parse(args.title ?? `Follow up with ${a.name}`);
    const priority = z.enum(["low","medium","high","critical"]).parse(args.priority ?? "medium");
    const dueDate = z.string().date().parse(args.dueDate ?? defaultDueDate(7));
    const rule=await ctx.c.repos.approvalPolicies.resolve(ctx.userId,"task.create",a.id);
    if(rule?.mode==="block") throw new Error("Task creation blocked by policy.");
    return {
      needsReview: rule?.mode==="always_require" || rule?.mode==="require_each" ||
        (rule?.mode==="approve_once" && !rule.budgetRemaining),
      preview: `Creating a ${priority} priority task on **${a.name}**:\n\n"${title}"\nDue ${formatDate(dueDate)}.`,
      rationale: "Scheduled follow-up.",
      confidence: 0,
      supporting: [a.name],
      arguments: {
        accountId: a.id,
        title,
        priority,
        dueDate,
        description: (args.description as string | undefined) ?? "",
      },
    };
  },

  async execute(ctx, args) {
    const accountId = String(args.accountId);
    const rule=await ctx.c.repos.approvalPolicies.resolve(ctx.userId,"task.create",accountId);
    if(rule?.mode==="block") throw new Error("Task creation blocked by policy.");
    if(!ctx.approvedByUser && rule && (rule.mode==="always_require" || rule.mode==="require_each" ||
       (rule.mode==="approve_once" && await ctx.c.repos.approvalPolicies.consumeBudget(rule.id)===null)))
      throw new Error("Task policy requires review.");
    const task = await ctx.c.services.tasks.create({
      accountId,
      title: String(args.title),
      description: String(args.description ?? ""),
      priority: (args.priority as "low" | "medium" | "high" | "critical") ?? "medium",
      dueDate: String(args.dueDate),
      suggestedOwner: (args.suggestedOwner as string | undefined) ?? null,
    });
    const links: Record<string, string | null> = {
      task: `/accounts/${accountId}?task=${task.id}`,
      account: `/accounts/${accountId}`,
    };
    return { taskId: task.id, title: task.title, accountId, links };
  },
};

// ---------------------------------------------------------------------------
// Direct scheduling instructions run once unless an explicit policy restricts them.
async function bookingPolicy(ctx: VerakionContext, accountId: string) {
  const actor = await ctx.c.repos.users.get(ctx.userId);
  if (!actor?.enabled || !["cs_manager", "cs_leadership", "revops", "admin"].includes(actor.role)) {
    throw new Error("Scheduling requires Customer Success write access.");
  }
  const rule = await ctx.c.repos.approvalPolicies.resolve(ctx.userId, "schedule.book_call", accountId);
  if (rule?.mode === "block") throw new Error("Booking blocked by policy.");
  const needsReview = rule?.mode === "always_require" || rule?.mode === "require_each"
    || (rule?.mode === "approve_once" && !rule.budgetRemaining);
  return { rule, needsReview };
}

const meeting = z.object({
  startTime: z.string().datetime({ offset: true }),
  endTime: z.string().datetime({ offset: true }),
  attendees: z.array(z.string().email()).max(49).default([]),
}).refine(({ startTime, endTime }) =>
  Date.parse(startTime) > Date.now() && Date.parse(endTime) > Date.parse(startTime),
  "Select a future time and a later end time.");

const scheduleCall: VerakionTool = {
  name: "schedule_call",
  description: "Schedule a call on the account using Google Calendar (or a Teams deep-link if Google not connected).",
  requiresApproval: false,

  async plan(ctx, args) {
    const a = await findAccount(ctx,args.accountId as string,args.accountName as string | undefined);
    if (!a) throw new Error("Specify a single matching account to schedule a call.");
    const { needsReview } = await bookingPolicy(ctx, a.id);
    const start = String(args.startTime ?? defaultCallStart());
    const { startTime, endTime, attendees } = meeting.parse({
      startTime: start, endTime: args.endTime ?? defaultCallEnd(start), attendees: args.attendees,
    });
    const agenda = String(args.agenda ?? `Customer success review with ${a.name}`);
    const googleStatus = await ctx.c.google.status(ctx.userId);
    const provider = googleStatus.connected ? "google" : "teams_deeplink";
    const risk = await ctx.c.repos.scores.latest(a.id);
    const why = buildWhyThisAccount(a, risk);
    return {
      needsReview,
      preview:
        `Scheduling a call with **${a.name}** at ${new Date(startTime).toLocaleString()}.\n` +
        `Provider: ${provider}${provider === "google" ? " (Google Meet link will be created)" : " (Teams deep-link)"}\n` +
        `Attendees: ${attendees.length ? attendees.join(", ") : "(none specified)"}\n` +
        `Agenda: ${agenda}`,
      rationale:
        provider === "google"
          ? "Google account is connected — booking directly."
          : "Google not connected — falling back to Teams deep-link.",
      confidence: 0,
      supporting: [a.name],
      expectedImpact: { metric: "renewal_protection", why },
      arguments: { accountId: a.id, startTime, endTime, attendees, agenda, provider },
    };
  },

  async execute(ctx, args) {
    const accountId = String(args.accountId);
    const times = meeting.parse(args);
    if(args.confirmedMailJobId) {
      await checkMeetingOffer(ctx.c,ctx.userId,accountId,String(args.confirmedMailJobId),times.attendees,times.startTime);
      if(args.provider!=="google") throw new Error("Reconnect Google to book confirmed times.");
    }
    const provider = z.enum(["google", "teams_deeplink"]).parse(args.provider);
    const authorize = async () => {
      const { rule, needsReview } = await bookingPolicy(ctx, accountId);
      if (ctx.approvedByUser) return;
      if (needsReview) throw new Error("Booking policy now requires review.");
      if (rule?.mode === "approve_once" && await ctx.c.repos.approvalPolicies.consumeBudget(rule.id) === null) {
        throw new Error("Booking authorization has expired.");
      }
    };
    const account = await ctx.c.repos.accounts.get(accountId);
    if (!account) throw new Error("Account vanished between plan and execute.");
    const risk = await ctx.c.repos.scores.latest(accountId);
    const why = buildWhyThisAccount(account, risk);
    if (provider === "google") {
      const accessToken = await ctx.c.google.getAccessToken(ctx.userId);
      const { createCalendarEvent, getBusyIntervals } = await import("../integrations/google.js");
      const busy = await getBusyIntervals(accessToken, times.startTime, times.endTime, times.attendees);
      if (busy.length) throw new Error("This time conflicts with an existing event. Choose another slot.");
      await authorize();
      const event = await createCalendarEvent(accessToken, {
        bookingKey: [ctx.userId,accountId,Date.parse(times.startTime)].join("/"),
        summary: `Customer Success Review — ${account.name}`,
        description: String(args.agenda),
        startTime: String(args.startTime),
        endTime: String(args.endTime),
        attendees: (args.attendees as string[]) ?? [],
      });
      const stored = await ctx.c.repos.scheduledCalls.insert({
        accountId,
        subject: `Customer Success Review — ${account.name}`,
        eventLink: event.htmlLink,
        outreachId: null,
        provider: "google",
        externalEventId: event.eventId,
        startTime: event.startTime,
        endTime: event.endTime,
        attendees: (args.attendees as string[]) ?? [],
        agenda: String(args.agenda),
        meetLink: event.meetLink,
        createdBy: ctx.userId,
      });
      const links: Record<string, string | null> = {
        event: event.htmlLink,
        meet: event.meetLink,
        account: `/accounts/${accountId}`,
      };
      return {
        callId: stored.id,
        eventLink: event.htmlLink,
        meetLink: event.meetLink,
        accountId,
        provider: "google",
        reasoning: why,
        note: null,
        links,
      };
    }
    await authorize();
    const { teamsMeetingDeepLink } = await import("../integrations/google.js");
    const link = teamsMeetingDeepLink(
      `Customer Success Review`,
      String(args.startTime),
      String(args.endTime),
      (args.attendees as string[]) ?? [],
      String(args.agenda),
    );
    const stored = await ctx.c.repos.scheduledCalls.insert({
      accountId,
      subject: "Customer Success Review",
      eventLink: null,
      outreachId: null,
      provider: "teams_deeplink",
      externalEventId: null,
      startTime: String(args.startTime),
      endTime: String(args.endTime),
      attendees: (args.attendees as string[]) ?? [],
      agenda: String(args.agenda),
      meetLink: link,
      createdBy: ctx.userId,
    });
    const links: Record<string, string | null> = {
      event: link,
      meet: link,
      account: `/accounts/${accountId}`,
    };
    return {
      callId: stored.id,
      deepLink: link,
      accountId,
      provider: "teams_deeplink",
      reasoning: why,
      note: "Google is not connected, so this is a Microsoft Teams meeting deep-link rather than a Google Calendar event with a Meet link. Connect Google in Settings to book directly on your calendar.",
      links,
    };
  },
};

// ---------------------------------------------------------------------------
// Tool: query_audit — read-only audit log query.
// ---------------------------------------------------------------------------
const queryAudit: VerakionTool = {
  name: "query_audit",
  description: "Search the immutable audit log by action, actor, or account.",
  requiresApproval: true, // read-only; loop short-circuits

  async plan(ctx, args) {
    const items = await ctx.c.repos.audit.query({
      accountId: args.accountId as string | undefined,
      action: args.action as string | undefined,
      page: 1,
      pageSize: 20,
    });
    const lines = items.items
      .slice(0, 12)
      .map((a) => `- ${a.timestamp} — ${a.action} by ${a.actorType}:${a.actorId.slice(0, 8)} (${a.outcome})`)
      .join("\n");
    return {
      preview: `${items.total} audit entries match.\n\n${lines}`,
      rationale: "Read-only audit query.",
      confidence: 0,
      supporting: items.items.slice(0, 5).map((i) => i.action),
      arguments: args,
    };
  },

  async execute(ctx, args) {
    const r = await this.plan(ctx, args);
    return { result: r.preview };
  },
};

// ---------------------------------------------------------------------------
// Tool: probe_connector_health — read-only diagnostic.
// ---------------------------------------------------------------------------
const probeConnectorHealth: VerakionTool = {
  name: "probe_connector_health",
  description: "Probe the health of all configured connectors (Google, CRM, etc).",
  requiresApproval: true, // read-only; loop short-circuits

  async plan(ctx) {
    const google = await ctx.c.health.probeGoogle(ctx.userId);
    const integrations = await ctx.c.health.probeIntegrations(ctx.userId);
    const all = [google, ...integrations];
    const lines = all.map(
      (h) => `- ${h.connectorId}: **${h.state}**${h.latencyMs ? ` (${h.latencyMs}ms)` : ""} — ${h.detail}`,
    );
    return {
      preview: lines.join("\n"),
      rationale: "Read-only health probe.",
      confidence: 0,
      supporting: all.map((h) => `${h.connectorId}:${h.state}`),
      arguments: {},
    };
  },

  async execute(ctx) {
    const r = await this.plan(ctx, {});
    return { summary: r.preview };
  },
};

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------
import { analyzeThread, coordinateFollowUp, checkMeetingOffer } from "../services/communication";
import { analyzeRevenue, measureOutcome } from "../services/intelligence";

type Analysis = (c:Container,userId:string,accountId:string)=>Promise<Record<string,unknown>>;

function specialistTool(name:string,description:string,service:Analysis,write=false):VerakionTool {
  return {
    name,description,requiresApproval:false,
    inputSchema:{type:"object",properties:{accountId:{type:"string",format:"uuid"}},required:["accountId"],additionalProperties:false},
    async plan(ctx,args) {
      const {accountId}=z.object({accountId:z.string().uuid()}).strict().parse(args);
      const account=await ctx.c.repos.accounts.get(accountId);
      if(!account) throw new Error("Account unavailable.");
      const result=write ? null : await service(ctx.c,ctx.userId,accountId);
      return {preview:result ? String(result.summary ?? JSON.stringify(result)) : "Reconcile follow-ups for "+account.name,
        rationale:description,confidence:0,arguments:{accountId},supporting:[account.name]};
    },
    async execute(ctx,args) {
      const {accountId}=z.object({accountId:z.string().uuid()}).strict().parse(args);
      if(write) {
        const actor=await ctx.c.repos.users.get(ctx.userId);
        if(!actor?.enabled || actor.role==="readonly") throw new Error("Manager access required.");
      }
      return service(ctx.c,ctx.userId,accountId);
    }
  };
}

const ALL: VerakionTool[] = [
  specialistTool("analyze_thread","Summarize linked account conversations and identify a pending reply.",analyzeThread),
  specialistTool("coordinate_follow_up","Reconcile internal follow-ups with account replies. Never send mail.",coordinateFollowUp,true),
  specialistTool("analyze_revenue","Compute monthly and annual revenue exposure and renewal context.",analyzeRevenue),
  specialistTool("measure_outcome","Compare recorded interventions with later observations without claiming causation.",measureOutcome),
  listAtRiskAccounts,
  summarizeAccount,
  generateOutreach,
  createTask,
  scheduleCall,
  queryAudit,
  probeConnectorHealth,
];

export const TOOL_REGISTRY = new Map<string, VerakionTool>();
for (const tool of ALL) {
  const owner = toolOwners.get(tool.name);
  if (!owner) throw new Error("Missing permission owner for " + tool.name);
  const check = async (ctx:VerakionContext) => {
    await requireAgent(ctx.c.repos.settings, owner);
    if (ctx.delegateId && ctx.delegateId !== owner) {
      await requireAgent(ctx.c.repos.settings, ctx.delegateId);
    }
    const actor = await ctx.c.repos.users.get(ctx.userId);
    const manager = actor && ["admin","cs_manager","cs_leadership","revops"].includes(actor.role);
    const viewerRead = actor?.role === "readonly" && readOnlyTools().has(tool.name)
      && !["query_audit","probe_connector_health"].includes(tool.name);
    if (!actor?.enabled || !(manager || viewerRead)) throw new Error("Workspace access changed. Check your permissions.");
  };
  TOOL_REGISTRY.set(tool.name, {
    ...tool,
    async plan(ctx, args) {
      await check(ctx);
      return tool.plan(ctx, args);
    },
    async execute(ctx, args) {
      await check(ctx);
      return tool.execute(ctx, args);
    },
  });
}

export function listTools(): Array<{ name: string; description: string; requiresApproval: boolean }> {
  return ALL.map((t) => ({
    name: t.name,
    description: t.description,
    requiresApproval: !readOnlyTools().has(t.name) && t.requiresApproval,
  }));
}

export function readOnlyTools(): Set<string> {
  return new Set([
    "list_at_risk_accounts",
    "summarize_account",
    "query_audit",
    "probe_connector_health",
    "analyze_thread", "analyze_revenue", "measure_outcome",
  ]);
}

// ---------------------------------------------------------------------------
// Pipeline labels + phases for the Claude-Code-style execution view.
//
// The FE renders a left-to-right pipeline. Each delegate/tool event carries a
// human label ("Drafting outreach") and an ordered phase ("drafting") so the
// pipeline can advance deterministically regardless of which subagent ran.
// These maps are the single source of truth and are exported so the SSE route,
// the orchestrator, and any future renderer agree on wording.
// ---------------------------------------------------------------------------

/** Ordered phases of an operator run. The FE renders them left-to-right. */
export type OrchestratorPhase =
  | "reviewing"
  | "prioritizing"
  | "delegating"
  | "creating"
  | "drafting"
  | "completed";

/** Stable ordering so the FE can place a phase on the pipeline. */
export const PHASE_ORDER: OrchestratorPhase[] = [
  "reviewing",
  "prioritizing",
  "delegating",
  "creating",
  "drafting",
  "completed",
];

/** Human label shown while a tool is invoked. */
const TOOL_LABEL: Record<string, string> = {
  list_at_risk_accounts: "Reviewing portfolio risk",
  summarize_account: "Reviewing account health",
  generate_outreach: "Drafting outreach",
  create_task: "Creating follow-up task",
  schedule_call: "Checking meeting availability",
  query_audit: "Reviewing audit history",
  probe_connector_health: "Checking connector health",
};

/** Pipeline phase a tool maps to. */
const TOOL_PHASE: Record<string, OrchestratorPhase> = {
  list_at_risk_accounts: "prioritizing",
  summarize_account: "reviewing",
  generate_outreach: "drafting",
  create_task: "creating",
  schedule_call: "creating",
  query_audit: "reviewing",
  probe_connector_health: "reviewing",
};

/** Subagent → human label for a delegate event. */
const SUBAGENT_LABEL: Record<string, string> = {
  outreach_agent: "Contacting Outreach Agent",
  calendar_agent: "Contacting Calendar Agent",
  account_intel_agent: "Contacting Account Intelligence Agent",
  task_agent: "Contacting Task Agent",
  connector_health_agent: "Contacting Connector Health Agent",
};

/** Label for a tool_invoke event; falls back to a generic phrasing. */
export function toolLabel(toolName: string): string {
  return TOOL_LABEL[toolName] ?? `Running ${toolName.replace(/_/g, " ")}`;
}

/** Pipeline phase for a tool_invoke event. */
export function toolPhase(toolName: string): OrchestratorPhase {
  return TOOL_PHASE[toolName] ?? "creating";
}

/** Label for a delegate event ("Contacting Calendar Agent"). */
export function subagentLabel(subagent: string): string {
  return SUBAGENT_LABEL[subagent] ?? `Contacting ${subagent.replace(/_/g, " ")}`;
}

// ----- helpers --------------------------------------------------------------

async function findAccount(ctx: VerakionContext, id?: string, name?: string) {
  if (id) return ctx.c.repos.accounts.get(id);
  if (!name?.trim()) return null;
  const term = name.trim().toLowerCase();
  const matches = (await ctx.c.repos.accounts.all()).filter(a=>a.name.toLowerCase().includes(term));
  const exact = matches.filter(a=>a.name.toLowerCase()===term);
  return exact.length===1 ? exact[0] : matches.length===1 ? matches[0] : null;
}

/**
 * Build the "why this account" explanation that accompanies an action so the
 * chat synthesis can justify the spend of attention in business terms: risk
 * band, primary driver, MRR exposed, and days to renewal. Pure formatting; used
 * by both generate_outreach and schedule_call and surfaced into
 * execution_result so the orchestrator names it inline.
 */
export function buildWhyThisAccount(
  account: { name: string; mrr: number | null; renewalDate: string | null },
  risk: { score: number; category: string; primaryRiskFactor: string } | null,
): string {
  const parts: string[] = [];
  const mrr = Number(account.mrr ?? 0);
  if (risk) {
    parts.push(`${account.name} is at ${risk.category} risk (${risk.score}) driven by ${risk.primaryRiskFactor}`);
  } else {
    parts.push(`${account.name} has no current risk score`);
  }
  if (mrr > 0) parts.push(`${formatCurrency(mrr)} MRR is exposed`);
  if (account.renewalDate) {
    const days = Math.round(
      (new Date(account.renewalDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24),
    );
    if (Number.isFinite(days)) {
      parts.push(days <= 0 ? "renewal is due now" : `renewal is ${formatDays(days)} out`);
    }
  }
  return parts.join("; ") + ".";
}

// ---------------------------------------------------------------------------
// Formatting helpers — shared by all tools so previews and tool_result text
// never surface 21.949188352263118 to the user. The agent loop uses these,
// the briefing fallback uses these, and the FE applies its own rounding too.
// ---------------------------------------------------------------------------

export function formatCurrency(n: number): string {
  if (!Number.isFinite(n)) return "$0";
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `$${(n / 1000).toFixed(1)}K`;
  return `$${Math.round(n)}`;
}

/**
 * Render a count of `unit`s with sensible decimal precision:
 *   12.0   sessions  →  "12 sessions"
 *   21.949 sessions  →  "22 sessions"
 *    0.49  sessions  →  "0.5 sessions"
 */
export function formatCount(n: number, unit: string): string {
  if (!Number.isFinite(n)) return `0 ${unit}`;
  const rounded = n >= 10 ? Math.round(n) : Math.round(n * 10) / 10;
  const display = Number.isInteger(rounded) ? rounded.toString() : rounded.toFixed(1);
  return `${display} ${unit}`;
}

/**
 * Render a 0..1 ratio as a percentage:
 *   0.16705 → "17%"
 *   0.0042  → "0.4%"
 *   2.5     → "250%"
 */
export function formatPercent(n: number): string {
  if (!Number.isFinite(n)) return "0%";
  const pct = n * 100;
  return String(Number(pct.toFixed(1)))+"%";
}

/**
 * Render a span in days with human-friendly precision:
 *    9.16   →  "9.2 days"
 *    0.5    →  "12 hours"
 *    0.04   →  "less than an hour"
 *    0.001  →  "less than an hour"
 */
export function formatDays(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "0 days";
  if (n < 1 / 24) return "less than an hour";
  if (n < 1) {
    const hours = Math.round(n * 24);
    return hours === 1 ? "1 hour" : `${hours} hours`;
  }
  const rounded = n >= 10 ? Math.round(n) : Math.round(n * 10) / 10;
  const display = Number.isInteger(rounded) ? rounded.toString() : rounded.toFixed(1);
  return `${display} ${display === "1" ? "day" : "days"}`;
}

/**
 * Render an ISO date or YYYY-MM-DD as "Mon DD, YYYY" so previews don't show
 * the raw "2026-07-19T00:00:00.000Z" timestamps that leak from the database.
 */
export function formatDate(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

/**
 * Render a signal value with type-aware precision. Ratios get the percent
 * formatter; counts (sessions, events) get formatCount; everything else gets
 * a generic one-decimal-place format. The aim is that summarize_account
 * never emits 21.949188352263118 again.
 */
function formatSignalValue(type: string, value: unknown): string {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return String(value);
  const t = type.toLowerCase();
  if (t.includes("ratio") || t.includes("pct") || t.endsWith("_rate")) {
    // Heuristic: values <= 1 are 0..1 ratios; >1 already in percent units.
    return n <= 1 ? formatPercent(n) : `${formatCount(n, "%").replace(" %", "")}%`;
  }
  if (t.includes("session") || t.includes("event") || t.includes("count") || t.includes("ticket")) {
    return formatCount(n, t.includes("session") ? "sessions" : t.includes("ticket") ? "tickets" : "");
  }
  if (t.includes("days")) return formatDays(n);
  // Generic — at most one decimal place.
  return Math.abs(n) >= 10 ? Math.round(n).toString() : (Math.round(n * 10) / 10).toString();
}

function defaultDueDate(daysAhead: number): string {
  // Cannot use Date.now() in some sandboxed contexts — but here we're inside
  // an HTTP handler so Date is available. Format as YYYY-MM-DD.
  const d = new Date(Date.now() + daysAhead * 24 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

function defaultCallStart(): string {
  // 24 hours from now, rounded to next hour.
  const d = new Date(Date.now() + 24 * 3600 * 1000);
  d.setMinutes(0, 0, 0);
  return d.toISOString();
}

function defaultCallEnd(startIso: string): string {
  const d = new Date(startIso);
  d.setMinutes(d.getMinutes() + 30);
  return d.toISOString();
}
