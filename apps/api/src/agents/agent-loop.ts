/**
 * Generic single-agent reasoning loop.
 *
 * Both the orchestrator and individual subagents use this loop:
 *   1. Call the LLM with the conversation + available tools.
 *   2. If the LLM emits tool_calls → execute each tool per the contract below,
 *      append the results as `role: 'tool'` messages, go back to (1).
 *   3. If the LLM emits a final text reply → return it.
 *   4. Bail out after maxIterations to prevent infinite loops.
 *
 * Tool dispatch:
 *   The loop reads `tool.requiresApproval` to pick one of three branches:
 *
 *     read-only (readOnlyTools)        — call tool.plan, surface preview as the
 *                                        tool_result. No DB writes.
 *
 *     requiresApproval = false         — user-instructed safe action. Persist
 *                                        an agent_plans row with status =
 *                                        'autonomous', call tool.execute
 *                                        immediately, record an agent_executions
 *                                        row + audit row, emit
 *                                        `execution_result` event with the
 *                                        result links, and surface a synthesised
 *                                        markdown tool_result text including the
 *                                        links so the LLM's synthesis names them.
 *
 *     requiresApproval = true          — destructive or externally-visible.
 *                                        Persist agent_plans row with status =
 *                                        'proposed' and STOP. The human
 *                                        approves/rejects via the HTTP route.
 *
 * Events: the loop is async-iterable, yielding {phase, ...} events so the
 * caller can stream "thinking", "delegating", "tool: X", "execution_result"
 * lines to SSE.
 */
import type { ChatMessage, Tool, LlmProvider } from "../llm";
import { ProviderError } from "../llm";
import {
  TOOL_REGISTRY,
  readOnlyTools,
  toolLabel,
  toolPhase,
  subagentLabel,
  type OrchestratorPhase,
  type VerakionContext,
  type VerakionTool,
} from "./verakion-tools";
import type {
  AgentExecutionRepository,
  AgentPlanRepository,
} from "../repositories/verakion";
import type { AuditService } from "@verakis/audit";

export interface AgentLoopOptions {
  client: LlmProvider;
  model: string;
  systemPrompt: string;
  initialUser: string;
  tools: Tool[];
  ctx: VerakionContext;
  maxIterations: number;
  plans: AgentPlanRepository;
  /**
   * Optional repositories needed for the auto-execution branch. When absent
   * (older tests that only exercise read-only tools), tools with
   * requiresApproval=false fall back to the gated/proposed path so the loop
   * does not silently execute side-effects without an audit row.
   */
  executions?: AgentExecutionRepository;
  audit?: AuditService;
  /** Optional: subagent meta-tool. The loop calls this when the LLM picks it. */
  onDelegate?: (subagent: string, task: string) => Promise<string>;
}

export type AgentEvent =
  | { type: "iteration_start"; iteration: number }
  | { type: "thinking" }
  | { type: "content_delta"; text: string }
  | {
      type: "tool_invoke";
      toolName: string;
      arguments: Record<string, unknown>;
      /** Human label for the pipeline ("Drafting outreach"). */
      label: string;
      /** Ordered pipeline phase. */
      phase: OrchestratorPhase;
    }
  | { type: "tool_result"; toolName: string; result: string; planId?: string | null }
  | {
      type: "execution_result";
      toolName: string;
      planId: string;
      result: Record<string, unknown>;
      links: Record<string, string | null>;
    }
  | {
      type: "delegate";
      subagent: string;
      task: string;
      /** Human label for the pipeline ("Contacting Calendar Agent"). */
      label: string;
      /** Always 'delegating' — present for FE uniformity. */
      phase: OrchestratorPhase;
    }
  | { type: "delegate_result"; subagent: string; result: string }
  | { type: "final"; text: string; iterations: number; planIds: string[]; tokensIn: number; tokensOut: number }
  | { type: "error"; message: string };

/**
 * Execute a single agent's tool-calling loop, yielding events as it goes.
 * The final `final` event carries the assistant's free-text reply plus any
 * plan ids the agent created (so the UI can render approval cards).
 */
export async function* runAgentLoop(opts: AgentLoopOptions): AsyncGenerator<AgentEvent> {
  const messages: ChatMessage[] = [
    { role: "system", content: opts.systemPrompt },
    { role: "user", content: opts.initialUser },
  ];
  const planIds: string[] = [];
  let tokensIn = 0;
  let tokensOut = 0;
  const ro = readOnlyTools();

  for (let iter = 1; iter <= opts.maxIterations; iter++) {
    yield { type: "iteration_start", iteration: iter };
    yield { type: "thinking" };

    // Safety net: LLM calls can fail with ProviderError (quota_exceeded,
    // rate_limited, auth, unavailable, transient, context_too_large, etc).
    // Without this guard the error bubbles up into the SSE route which emits
    // a single raw `error` event and closes the stream — the user sees
    // nothing useful. Instead, translate the failure into a deterministic
    // apology with retry guidance, and emit a `final` event so downstream
    // consumers (verakion-stream.ts) can persist a coherent assistant
    // message and clean up the conversation row.
    let resp;
    try {
      resp = await opts.client.chat({
        model: opts.model,
        messages,
        tools: opts.tools,
        tool_choice: "auto",
        max_tokens: 1024,
      });
    } catch (err) {
      const apology = providerErrorApology(err);
      yield { type: "error", message: apology.errorMessage };
      yield {
        type: "final",
        text: apology.finalText,
        iterations: iter,
        planIds: [],
        tokensIn: 0,
        tokensOut: 0,
      };
      return;
    }
    tokensIn += resp.usage?.prompt_tokens ?? 0;
    tokensOut += resp.usage?.completion_tokens ?? 0;
    const m = resp.message;
    messages.push(m);

    if (m.content && m.content.length > 0) {
      yield { type: "content_delta", text: m.content };
    }

    if (resp.finish_reason !== "tool_calls" || !m.tool_calls || m.tool_calls.length === 0) {
      yield {
        type: "final",
        text: m.content ?? "",
        iterations: iter,
        planIds,
        tokensIn,
        tokensOut,
      };
      return;
    }

    // Execute each tool call sequentially. Tool results are appended to the
    // message list so the next LLM call sees them.
    for (const tc of m.tool_calls) {
      let args: Record<string, unknown>;
      try {
        args = JSON.parse(tc.function.arguments || "{}");
      } catch {
        args = {};
      }

      // ---- delegate meta-tool ----
      if (tc.function.name === "delegate" && opts.onDelegate) {
        const subagent = String(args.subagent ?? "");
        const task = String(args.task ?? "");
        yield { type: "delegate", subagent, task, label: subagentLabel(subagent), phase: "delegating" };
        try {
          const result = await opts.onDelegate(subagent, task);
          yield { type: "delegate_result", subagent, result };
          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            content: result,
            name: "delegate",
          });
        } catch (err) {
          const msg = (err as Error).message;
          yield { type: "error", message: `delegate(${subagent}) failed: ${msg}` };
          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            content: `Error: ${msg}`,
            name: "delegate",
          });
        }
        continue;
      }

      // ---- regular Verakion tool ----
      const tool = TOOL_REGISTRY.get(tc.function.name);
      if (!tool || (opts.tools.length && !opts.tools.some(t=>t.function.name===tc.function.name))) {
        const msg = `Tool ${tc.function.name} is not registered for this agent.`;
        yield { type: "tool_result", toolName: tc.function.name, result: msg };
        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: msg,
          name: tc.function.name,
        });
        continue;
      }
      yield {
        type: "tool_invoke",
        toolName: tool.name,
        arguments: args,
        label: toolLabel(tool.name),
        phase: toolPhase(tool.name),
      };

      try {
        const proposal = await tool.plan(opts.ctx, args);
        if (ro.has(tool.name)) {
          // Read-only: surface preview directly as tool result.
          yield { type: "tool_result", toolName: tool.name, result: proposal.preview };
          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            content: proposal.preview,
            name: tool.name,
          });
        } else if (!tool.requiresApproval && !proposal.needsReview && opts.executions && opts.audit) {
          // ---- auto-execution branch ----
          // User-instructed safe action. Persist plan as 'autonomous',
          // execute immediately, record audit + execution rows, and surface
          // direct links inline.
          for await (const ev of runAutoExecution({
            tool,
            args,
            proposal,
            ctx: opts.ctx,
            plans: opts.plans,
            executions: opts.executions,
            audit: opts.audit,
            messages,
            toolCallId: tc.id,
          })) {
            if (ev.type === "tool_result" && ev.planId) {
              planIds.push(ev.planId);
            }
            yield ev;
          }
        } else {
          // ---- gated/proposed branch ----
          // Either tool.requiresApproval is true OR the loop lacks
          // executions/audit repositories (test path). Persist plan and stop.
          const plan = await opts.plans.insert({
            threadId: opts.ctx.threadId,
            userId: opts.ctx.userId,
            toolName: tool.name,
            arguments: proposal.arguments,
            preview: proposal.preview,
            rationale: proposal.rationale,
            // Confidence is intentionally not surfaced anywhere; we persist 0
            // to keep the schema column populated without misleading callers.
            confidence: 0,
            supporting: proposal.supporting,
            expectedImpact: proposal.expectedImpact ?? null,
          });
          planIds.push(plan.id);
          const summary =
            `Plan created (id ${plan.id.slice(0, 8)}); awaiting human approval.\n\n` + proposal.preview;
          yield { type: "tool_result", toolName: tool.name, result: summary, planId: plan.id };
          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            content: summary,
            name: tool.name,
          });
        }
      } catch (err) {
        const errMsg = `Tool ${tool.name} failed: ${(err as Error).message}`;
        yield { type: "tool_result", toolName: tool.name, result: errMsg };
        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: errMsg,
          name: tool.name,
        });
      }
    }
  }

  // Hit iteration cap.
  yield {
    type: "final",
    text: "I'm stopping here — I've reached my reasoning step budget for this turn. Ask me to continue if you'd like me to keep going.",
    iterations: opts.maxIterations,
    planIds,
    tokensIn,
    tokensOut,
  };
}

interface AutoExecOpts {
  tool: VerakionTool;
  args: Record<string, unknown>;
  proposal: Awaited<ReturnType<VerakionTool["plan"]>>;
  ctx: VerakionContext;
  plans: AgentPlanRepository;
  executions: AgentExecutionRepository;
  audit: AuditService;
  messages: ChatMessage[];
  toolCallId: string;
}

/**
 * Execute a user-instructed safe action immediately, with full audit trail.
 * Persists an agent_plans row with status='autonomous', runs tool.execute,
 * records an agent_executions row, writes an audit log entry, and yields
 * the execution_result + tool_result events.
 *
 * Failures are caught and surfaced as tool_result text + a failed plan/exec
 * pair so the audit trail is consistent regardless of outcome.
 */
async function* runAutoExecution(o: AutoExecOpts): AsyncGenerator<AgentEvent> {
  // 1. Persist plan as 'autonomous' so the audit + UI know this action ran
  //    without an explicit Approve click.
  const plan = await o.plans.insert({
    threadId: o.ctx.threadId,
    userId: o.ctx.userId,
    toolName: o.tool.name,
    arguments: o.proposal.arguments,
    preview: o.proposal.preview,
    rationale: o.proposal.rationale,
    confidence: 0,
    supporting: o.proposal.supporting,
    expectedImpact: o.proposal.expectedImpact ?? null,
  });
  const claimed = await o.plans.setStatus(plan.id, "executing", {
    decidedBy: o.ctx.userId,
    decisionReason: "auto-approved (user-instructed safe action)",
  });

  if (claimed===null) throw new Error("Plan already claimed.");
  const started = Date.now();
  try {
    const result = await o.tool.execute(o.ctx, o.proposal.arguments);
    await o.plans.setStatus(plan.id, "autonomous", { decidedBy: o.ctx.userId });
    await o.executions.record({
      planId: plan.id,
      status: "executed",
      result,
      error: null,
      durationMs: Date.now() - started,
      attempt: 1,
    });

    // Audit row — same shape as the approval-flow row in VerakionService so
    // reporting/analytics treat both paths identically.
    await o.audit.record({
      actorType: "user",
      actorId: o.ctx.userId,
      action: `verakion.plan.executed.${o.tool.name}`,
      trigger: "verakion",
      accountId: (o.proposal.arguments.accountId as string | undefined) ?? null,
      inputs: o.proposal.arguments,
      outputs: result,
      approvalDecision: "not_required",
      outcome: "success",
      correlationId: plan.id,
    });

    const links = (result.links ?? {}) as Record<string, string | null>;
    yield {
      type: "execution_result",
      toolName: o.tool.name,
      planId: plan.id,
      result,
      links,
    };

    const synthesized = renderAutoExecResult(o.tool.name, o.proposal.preview, result, links);
    yield {
      type: "tool_result",
      toolName: o.tool.name,
      result: synthesized,
      planId: plan.id,
    };
    o.messages.push({
      role: "tool",
      tool_call_id: o.toolCallId,
      content: synthesized,
      name: o.tool.name,
    });
  } catch (err) {
    const msg = (err as Error).message;
    await o.plans.setStatus(plan.id, "failed", {
      decidedBy: o.ctx.userId,
      decisionReason: msg,
    });
    await o.executions.record({
      planId: plan.id,
      status: "failed",
      result: {},
      error: msg,
      durationMs: Date.now() - started,
      attempt: 1,
    });
    await o.audit.record({
      actorType: "user",
      actorId: o.ctx.userId,
      action: `verakion.plan.failed.${o.tool.name}`,
      trigger: "verakion",
      accountId: (o.proposal.arguments.accountId as string | undefined) ?? null,
      inputs: o.proposal.arguments,
      outputs: { error: msg },
      approvalDecision: "not_required",
      outcome: "failure",
      correlationId: plan.id,
    });
    const errMsg = `Tool ${o.tool.name} failed: ${msg}`;
    yield { type: "tool_result", toolName: o.tool.name, result: errMsg, planId: plan.id };
    o.messages.push({
      role: "tool",
      tool_call_id: o.toolCallId,
      content: errMsg,
      name: o.tool.name,
    });
  }
}

/**
 * Build the markdown tool_result string for an auto-executed tool so the
 * LLM's next synthesis naturally incorporates the direct action links.
 * Pure formatting — no I/O.
 */
function renderAutoExecResult(
  toolName: string,
  preview: string,
  result: Record<string, unknown>,
  links: Record<string, string | null>,
): string {
  const parts: string[] = [];
  parts.push(result.provider === "teams_deeplink" ? "Prepared a Teams link. No event was booked." : `Done. ${preview}`);

  // "Why this account" reasoning so the orchestrator's synthesis justifies the
  // action in business terms rather than just announcing it.
  const reasoning = typeof result.reasoning === "string" ? result.reasoning : null;
  if (reasoning) parts.push(`\nWhy this account: ${reasoning}`);

  // Inline draft preview for outreach so the chat can show subject + body
  // without a second round-trip.
  const subject = typeof result.subject === "string" ? result.subject : null;
  const body = typeof result.body === "string" ? result.body : null;
  if (subject) {
    parts.push(`\nDraft subject: ${subject}`);
    if (body) parts.push(`Draft body:\n${body}`);
  }

  const linkLines: string[] = [];
  const seen=new Set<string>();
  for (const [key, val] of Object.entries(links)) {
    if (!val || seen.has(val)) continue;
    seen.add(val);
    const label=result.provider==="teams_deeplink" && key==="event" ? "Open in Teams" : prettyLinkLabel(key, toolName);
    linkLines.push(`- ${label}: ${val}`);
  }
  if (linkLines.length > 0) {
    parts.push("\nLinks:");
    parts.push(linkLines.join("\n"));
  }

  // A connectivity note (e.g. Teams fallback, Gmail mirror skipped) so the
  // synthesis can relay it honestly.
  const note = typeof result.note === "string" ? result.note : null;
  if (note) parts.push(`\nNote: ${note}`);

  // Append a compact JSON summary so the model has the raw ids if it wants
  // them; kept short to avoid filling the context window.
  const idLine = compactIds(result);
  if (idLine) parts.push(`\n${idLine}`);
  return parts.join("\n");
}

function prettyLinkLabel(key: string, toolName: string): string {
  switch (key) {
    case "draftInGmail":
      return "Open draft in Gmail";
    case "inAppDraft":
      return "Open draft in Verakis";
    case "event":
      return toolName === "schedule_call" ? "Calendar event" : "Event";
    case "meet":
      return "Google Meet link";
    case "task":
      return "Open task in Verakis";
    case "account":
      return "Open account";
    default:
      return key;
  }
}

function compactIds(result: Record<string, unknown>): string {
  const ids: string[] = [];
  for (const k of ["outreachId", "taskId", "callId"]) {
    const v = result[k];
    if (typeof v === "string" && v.length > 0) ids.push(`${k}=${v}`);
  }
  return ids.length > 0 ? ids.join(" ") : "";
}

/**
 * Translate a thrown ProviderError (or unknown error) into a calm,
 * deterministic apology + an error message suitable for the SSE `error`
 * event. The apology never reveals API keys, never asks the user to retry
 * blindly when the failure is non-retryable (auth, quota), and always
 * suggests the platform's read-only fallbacks so the session is not a
 * dead-end.
 *
 * Kept as a free function so it can be unit-tested independently of the
 * full agent loop.
 */
export function providerErrorApology(err: unknown): { errorMessage: string; finalText: string } {
  const pe = err instanceof ProviderError ? err : null;
  const kind = pe?.kind ?? "unknown";
  const errorMessage = pe ? `${pe.provider ?? "llm"}:${kind}: ${pe.message}` : (err as Error)?.message ?? "Unknown LLM failure";

  let finalText: string;
  switch (kind) {
    case "quota_exceeded":
      // We arrive here when EVERY configured leg has surfaced a quota error.
      // `pe.provider` names the leg that surfaced last — that is the fallback
      // when failover engaged, otherwise the primary. Phrase honestly:
      finalText =
        pe?.provider && pe.provider !== "openrouter"
          ? `Both LLM providers are out of quota (last failure: ${pe.provider}). The platform's read-only views (Accounts, Dashboard, Audit) still work — restore credit on OpenRouter or Gemini to bring chat back.`
          : "OpenRouter quota is exhausted. If GEMINI_API_KEY is configured for failover, it also appears to be at capacity. Read-only views (Accounts, Dashboard, Audit) still work in the meantime.";
      break;
    case "rate_limited":
      finalText = "I'm being rate-limited by the LLM provider. Please wait 30 seconds and try again.";
      break;
    case "auth":
      finalText =
        "The LLM provider rejected our credentials. Ask an admin to verify OPENROUTER_API_KEY and GEMINI_API_KEY.";
      break;
    case "unavailable":
    case "transient":
      finalText =
        "The LLM provider is temporarily unavailable. The failover layer tried both legs. Please try again in a moment.";
      break;
    case "invalid_request":
    case "context_too_large":
      finalText = "Something about that request can't be processed. Try rephrasing or shortening it.";
      break;
    default: {
      const detail = pe?.message ?? (err as Error)?.message ?? "no detail";
      finalText =
        `I hit an unexpected LLM error and can't complete this turn: ${detail}. ` +
        "You can still view at-risk accounts on the Accounts page or the Dashboard while we investigate.";
      break;
    }
  }
  return { errorMessage, finalText };
}
