import { enqueueGoal } from "../../agents/goals";
import { rankMemory, recallPattern } from "../../llm/memory-search";
/**
 * Verakion v2 — SSE streaming chat endpoint.
 *
 *   POST /api/v1/verakion/stream with bearer authentication and a JSON body.
 *
 * Server-Sent Events because they are one-way (server → browser), survive
 * proxies and intermediaries far better than WebSockets, and the agent loop
 * is naturally streamable. Prompts and credentials stay out of URLs.
 *
 * Stream event types (event: name | data: JSON):
 *   thinking            orchestrator is calling the LLM
 *   delegating          { subagent, task, label, phase } — invoking a subagent
 *   subagent_thinking   { subagent } — subagent is calling its LLM
 *   tool_invoke         { subagent?, toolName, arguments, label, phase }
 *   tool_result         { toolName, result, planId? }
 *   execution_result    { toolName, planId, result, links } — auto-executed
 *                       safe action; SPA renders direct action links
 *   subagent_done       { subagent, result }
 *   content             { text } — assistant text chunk
 *   done                { messageId, planIds[], tokensIn, tokensOut, runId }
 *   error               { message }
 *
 * The orchestrator agent loop produces events; this endpoint serialises them
 * as SSE and persists conversation/plan rows as side-effects of certain events.
 *
 * Persisted execution trace:
 *   A run_id is minted up front and shared between the orchestrator_runs row
 *   and the chat_messages.run_id of the assistant reply. Every MEANINGFUL step
 *   (delegate, tool_invoke, tool_result, execution_result, error, final) is
 *   ALSO written to execution_trace_steps with a monotonic seq + timing, so the
 *   expandable execution-log UI can re-open the trace for any past message via
 *   GET /api/v1/verakion/messages/:messageId/trace. Trace writes are
 *   best-effort: a failure there is logged but never breaks the live stream.
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { requireRole } from "../auth";
import { runAgentLoop } from "../../agents/agent-loop";
import { localProvider } from "../../llm/local-provider";
import { Errors } from "@verakis/core";
import type { Container } from "../../container";
import { buildLlmProvider } from "../../llm";
import { runOrchestrator } from "../../agents/orchestrator";
import type { VerakionContext } from "../../agents/verakion-tools";
import type { NewTraceStep, TraceKind } from "../../repositories/verakion";

export function registerVerakionStreamRoutes(app: FastifyInstance, c: Container): void {
  app.post("/api/v1/verakion/stream", { preHandler: requireRole("cs_manager") }, async (req, reply) => {
    const q = z.object({
      content: z.string().trim().min(1).max(8000),
      threadId: z.union([z.literal("new"), z.string().uuid()]).default("new"),
    }).strict().parse(req.body);
    const userId = req.user!.id;
    const llm = buildLlmProvider(c.config);
    const recall = recallPattern.exec(q.content.trim());
    const goal=/^start (recovery|review) for (.{1,150})$/i.exec(q.content.trim());
    const local = !!goal || !!recall || !llm.available();
    const model = local ? localProvider.name : c.config.VERAKION_ORCHESTRATOR_MODEL;

    // Resolve or create the chat thread.
    let thread = q.threadId && q.threadId !== "new"
      ? await c.repos.chatThreads.get(userId, q.threadId)
      : null;
    if (!thread && q.threadId !== "new") throw Errors.notFound("Thread", q.threadId);
    if (!thread) {
      thread = await c.repos.chatThreads.create(userId, autoTitle(q.content));
    }

    // Persist the user message before we start the LLM.
    const userMsg = await c.repos.chatMessages.insert({
      threadId: thread.id,
      role: "user",
      content: q.content,
    });

    // Preserve only the CORS headers set by Fastify's origin allowlist.
    reply.hijack();
    reply.raw.writeHead(200, {
      "Access-Control-Allow-Origin": reply.getHeader("access-control-allow-origin") ?? "",
      Vary: "Origin",
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "X-Content-Type-Options": "nosniff",
    });
    const send = (event: string, data: unknown): void => {
      reply.raw.write(`event: ${event}\n`);
      reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    const client = llm;
    const ctx: VerakionContext = { c, userId, threadId: thread.id };

    // Load conversation history (last 12 non-system turns).
    const recentMessages = await c.repos.chatMessages.listForThread(thread.id, 30);
    const history = recentMessages
      .filter((m) => m.role === "user" || m.role === "assistant" || m.role === "tool")
      .slice(-12)
      .map((m) => ({ role: m.role as "user" | "assistant" | "tool", content: m.content }));

    // Mint the run id up front so it can be shared between the orchestrator_runs
    // row, the assistant chat_messages.run_id, and every execution_trace_steps
    // row. orchestrator_runs.id defaults to gen_random_uuid() but accepts an
    // explicit id.
    const runId = randomUUID();
    send("thread", { id: thread.id, title: thread.title });
    send("run", { runId });

    const startedAt = Date.now();
    let assistantText = "";
    let finalPlanIds: string[] = [];
    let tokensIn = 0;
    let tokensOut = 0;
    let activeSubagent: string | null = null;

    // --- execution-trace recorder ---------------------------------------
    // Monotonic seq + per-kind timing. Best-effort: a trace write must never
    // break the live SSE stream, so each insert is fire-and-forget with a
    // logged catch. We await sequentially via a small in-process queue so the
    // monotonic seq is preserved without blocking the event emit.
    let seq = 0;
    let tracePromise: Promise<void> = Promise.resolve();
    const recordStep = (step: Omit<NewTraceStep, "runId" | "threadId" | "userId" | "seq">): void => {
      const full: NewTraceStep = {
        runId,
        threadId: thread!.id,
        userId,
        seq: seq++,
        ...step,
      };
      tracePromise = tracePromise.then(async () => {
        try {
          await c.repos.executionTrace.insert(full);
        } catch (err) {
          console.warn(`execution trace step (run ${runId}): ${(err as Error).message}`);
        }
      });
    };
    // Timing: track the start of the most recent in-flight tool/delegate so a
    // matching tool_result can carry duration_ms.
    const startTimes = new Map<string, number>();

    try {
      let memory = recall ? rankMemory(await c.repos.agentMemory.list(userId),recall[1] ?? "")
        .map(m => m.kind + " · " + m.key + " = " + JSON.stringify(m.value)).join("\n\n") : "";
      if(recall?.[1] && !memory) memory="No saved memories match that topic.";
      if(goal) {
        const matches=(await c.repos.accounts.all()).filter(a=>a.name.toLowerCase()===goal[2].trim().toLowerCase());
        if(matches.length!==1) memory="Choose one matching account in Goals.";
        else {
          const started=await enqueueGoal(c,userId,{accountId:matches[0].id,requestId:userMsg.id,
            kind:goal[1].toLowerCase()==="review"?"review":"recovery"},thread.id);
          memory="Queued "+goal[1].toLowerCase()+" for "+matches[0].name+". See Goals for steps and results ("+started.id.slice(0,8)+").";
        }
      }
      const events = local ? runAgentLoop({
        client: localProvider, ctx, model, systemPrompt: memory, initialUser: q.content,
        maxIterations: 2, tools: [], plans: c.repos.agentPlans,
        executions: c.repos.agentExecutions, audit: c.audit,
      }) : runOrchestrator({
        c,
        client,
        ctx,
        userText: q.content,
        history,
      });
      for await (const ev of events) {
        switch (ev.type) {
          case "iteration_start":
            send("thinking", { phase: activeSubagent ? `${activeSubagent}_thinking` : "thinking" });
            break;
          case "delegate":
            send("delegating", { subagent: ev.subagent, task: ev.task, label: ev.label, phase: ev.phase });
            break;
          case "subagent_start":
            activeSubagent = ev.subagent;
            send("subagent_start", { subagent: ev.subagent, task: ev.task, label: ev.label, phase: ev.phase });
            recordStep({
              kind: "delegate",
              subagent: ev.subagent,
              summary: ev.label,
              detail: { task: ev.task, phase: ev.phase },
              startedAt: new Date().toISOString(),
            });
            break;
          case "subagent_event": {
            const inner = ev.event;
            if (inner.type === "thinking") {
              send("subagent_thinking", { subagent: ev.subagent });
            } else if (inner.type === "tool_invoke") {
              send("tool_invoke", {
                subagent: ev.subagent,
                toolName: inner.toolName,
                arguments: inner.arguments,
                label: inner.label,
                phase: inner.phase,
              });
              startTimes.set(`${ev.subagent}:${inner.toolName}`, Date.now());
              recordStep({
                kind: "tool_invoke",
                subagent: ev.subagent,
                toolName: inner.toolName,
                summary: inner.label,
                detail: { arguments: inner.arguments, phase: inner.phase },
                startedAt: new Date().toISOString(),
              });
            } else if (inner.type === "tool_result") {
              send("tool_result", {
                subagent: ev.subagent,
                toolName: inner.toolName,
                result: inner.result,
                planId: inner.planId ?? null,
              });
              const startedMs = startTimes.get(`${ev.subagent}:${inner.toolName}`);
              recordStep({
                kind: "tool_result",
                subagent: ev.subagent,
                toolName: inner.toolName,
                summary: truncate(inner.result, 280),
                detail: { result: inner.result, planId: inner.planId ?? null },
                durationMs: startedMs ? Date.now() - startedMs : null,
              });
            } else if (inner.type === "execution_result") {
              send("execution_result", {
                subagent: ev.subagent,
                toolName: inner.toolName,
                planId: inner.planId,
                result: inner.result,
                links: inner.links,
              });
              recordStep({
                kind: "execution_result",
                subagent: ev.subagent,
                toolName: inner.toolName,
                summary: `Executed ${inner.toolName}`,
                detail: { result: inner.result, links: inner.links, planId: inner.planId },
              });
            } else if (inner.type === "error") {
              send("error", { message: inner.message, subagent: ev.subagent });
              recordStep({
                kind: "error",
                subagent: ev.subagent,
                summary: truncate(inner.message, 280),
                detail: { message: inner.message },
              });
            } else if (inner.type === "content_delta" && inner.text) {
              send("subagent_content", { subagent: ev.subagent, text: inner.text });
            }
            break;
          }
          case "subagent_done":
            activeSubagent = null;
            send("subagent_done", { subagent: ev.subagent, result: ev.result });
            break;
          case "tool_invoke":
            send("tool_invoke", {
              toolName: ev.toolName,
              arguments: ev.arguments,
              label: ev.label,
              phase: ev.phase,
            });
            startTimes.set(`orchestrator:${ev.toolName}`, Date.now());
            recordStep({
              kind: "tool_invoke",
              toolName: ev.toolName,
              summary: ev.label,
              detail: { arguments: ev.arguments, phase: ev.phase },
              startedAt: new Date().toISOString(),
            });
            break;
          case "tool_result": {
            send("tool_result", { toolName: ev.toolName, result: ev.result, planId: ev.planId ?? null });
            const startedMs = startTimes.get(`orchestrator:${ev.toolName}`);
            recordStep({
              kind: "tool_result",
              toolName: ev.toolName,
              summary: truncate(ev.result, 280),
              detail: { result: ev.result, planId: ev.planId ?? null },
              durationMs: startedMs ? Date.now() - startedMs : null,
            });
            break;
          }
          case "execution_result":
            send("execution_result", {
              toolName: ev.toolName,
              planId: ev.planId,
              result: ev.result,
              links: ev.links,
            });
            recordStep({
              kind: "execution_result",
              toolName: ev.toolName,
              summary: `Executed ${ev.toolName}`,
              detail: { result: ev.result, links: ev.links, planId: ev.planId },
            });
            break;
          case "content_delta":
            assistantText += ev.text;
            send("content", { text: ev.text });
            break;
          case "final": {
            // The orchestrator's last content_delta is also captured as
            // ev.text — guard against double-emitting if they match.
            if (ev.text && !assistantText.endsWith(ev.text)) {
              assistantText += ev.text;
              send("content", { text: ev.text });
            }
            finalPlanIds = ev.planIds;
            tokensIn = ev.tokensIn;
            tokensOut = ev.tokensOut;
            recordStep({
              kind: "final",
              summary: truncate(ev.text, 280),
              detail: { planIds: ev.planIds, iterations: ev.iterations },
            });
            break;
          }
          case "error":
            send("error", { message: ev.message });
            recordStep({
              kind: "error",
              summary: truncate(ev.message, 280),
              detail: { message: ev.message },
            });
            break;
        }
      }
    } catch (err) {
      const msg = (err as Error).message;
      send("error", { message: msg });
      recordStep({ kind: "error", summary: truncate(msg, 280), detail: { message: msg } });
      await tracePromise.catch(() => undefined);
      reply.raw.end();
      return;
    }
    // Drain any queued trace writes before we persist the message / run rows.
    await tracePromise.catch(() => undefined);

    // Persist assistant message + run record. The assistant message carries the
    // shared run_id so the FE can fetch the execution trace for this reply later.
    const assistantMsg = await c.repos.chatMessages.insert({
      threadId: thread.id,
      role: "assistant",
      content: assistantText || "(no response)",
      toolCalls: [],
      planId: finalPlanIds[0] ?? null,
      runId,
      modelVersion: model,
    });
    await c.repos.chatThreads.touch(thread.id);

    // Back-fill message_id onto the trace steps now that the assistant message
    // exists. Best-effort — the steps are already readable by run_id.
    await c.repos.executionTrace.attachMessage(runId, assistantMsg.id).catch((err) => {
      console.warn(`attach trace message (run ${runId}): ${(err as Error).message}`);
    });

    const duration = Date.now() - startedAt;
    // Use the explicit runId so orchestrator_runs.id matches the trace + message.
    await c.pool.query(
      `INSERT INTO orchestrator_runs
         (id, thread_id, user_id, user_message_id, trigger_text, status,
          model, input_tokens, output_tokens, duration_ms, finished_at)
       VALUES ($1,$2,$3,$4,$5,'completed',$6,$7,$8,$9, now())`,
      [
        runId,
        thread.id,
        userId,
        userMsg.id,
        q.content.slice(0, 4000),
        model,
        tokensIn,
        tokensOut,
        duration,
      ],
    );

    send("done", {
      messageId: assistantMsg.id,
      runId,
      planIds: finalPlanIds,
      tokensIn,
      tokensOut,
      durationMs: duration,
    });
    reply.raw.end();

    // Auto-summarise the thread once it crosses the 6-message threshold. Run
    // after the stream is closed so the user is not blocked on a second LLM
    // call. Debounce: only re-summarise every Nth message past the threshold
    // so we don't spend an LLM round-trip on every single turn of a long
    // conversation.
    if (!local) void maybeAutoSummariseThread(c, userId, thread.id, client).catch((err) => {
      // Best-effort. We log and move on; a missing summary is not user-visible
      // beyond the sidebar.
      console.warn(`auto-summarise thread ${thread.id}: ${(err as Error).message}`);
    });

    return reply;
  });

  // -------------------------------------------------------------------------
  // POST /api/v1/verakion/threads/:id/summarize
  //   Explicit (re-)summarise a thread. Runs the LLM over the thread's
  //   messages and writes a 1-2 sentence summary to chat_threads.thread_summary.
  //   Returns the summary so the FE can update the sidebar immediately.
  // -------------------------------------------------------------------------
  app.post("/api/v1/verakion/threads/:id/summarize", async (req, reply) => {
    if (!req.user) throw Errors.unauthorized();
    const { id } = req.params as { id: string };
    const thread = await c.repos.chatThreads.get(req.user.id, id);
    if (!thread) throw Errors.notFound("Thread", id);

    const llm = buildLlmProvider(c.config);
    if (!llm.available()) {
      throw Errors.validation("No LLM provider available; cannot summarise.", {
        recovery: "Configure OPENROUTER_API_KEY or GEMINI_API_KEY.",
      });
    }
    const summary = await summariseThread(c, llm, id);
    const updated = await c.repos.chatThreads.setSummary(req.user.id, id, summary);
    if (!updated) throw Errors.notFound("Thread", id);
    reply.code(200);
    return { summary };
  });
}

/**
 * Auto-summarise the thread when message count > 6 and we are at a "good"
 * boundary (every 4 messages past the threshold). Best-effort.
 */
async function maybeAutoSummariseThread(
  c: Container,
  userId: string,
  threadId: string,
  llm: ReturnType<typeof buildLlmProvider>,
): Promise<void> {
  const count = await c.repos.chatThreads.messageCount(threadId);
  if (count <= 6) return;
  // Debounce: summarise on the 7th message, then every 4 messages.
  if (count !== 7 && (count - 7) % 4 !== 0) return;
  if (!llm.available()) return;
  const summary = await summariseThread(c, llm, threadId);
  await c.repos.chatThreads.setSummary(userId, threadId, summary);
}

/**
 * Run a short LLM call to produce a 1-2 sentence summary of the thread's
 * recent messages. Truncated input so we stay well under any context limit.
 */
async function summariseThread(
  c: Container,
  llm: ReturnType<typeof buildLlmProvider>,
  threadId: string,
): Promise<string> {
  const messages = await c.repos.chatMessages.listForThread(threadId, 40);
  const transcript = messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => `${m.role}: ${m.content.slice(0, 600)}`)
    .join("\n");
  const res = await llm.chat({
    model: c.config.VERAKION_SUBAGENT_MODEL,
    messages: [
      {
        role: "system",
        content:
          "You write 1-2 sentence summaries of customer-success chat threads. Plain English. No emoji. Mention the account(s) and the action taken or asked for. Past tense.",
      },
      {
        role: "user",
        content: `Summarise this conversation in 1-2 sentences:\n\n${transcript}`,
      },
    ],
    max_tokens: 120,
    temperature: 0.3,
  });
  return (res.message.content ?? "").trim() || "(no summary)";
}

function autoTitle(text: string): string {
  return text.slice(0, 60).trim() || "New conversation";
}

/** Compact a trace summary so the steps table stays readable. */
function truncate(s: string, max: number): string {
  if (!s) return "";
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

// TraceKind is imported only for its type; reference it so the import is not
// flagged unused when the file is type-checked in isolation.
export type _TraceKind = TraceKind;

// Reply is referenced only for its types in the signature — silences unused warning when bundling.
export type _SSEReply = FastifyReply;
