/**
 * agent-loop safety-net tests.
 *
 * Repro of the SSE-never-completes regression: when the upstream LLM client
 * throws a ProviderError (e.g. OpenRouter 402 quota_exceeded with no Gemini
 * leg), the loop must NOT let the error propagate. It must emit an `error`
 * event and then a `final` event so the SSE route can persist a coherent
 * assistant message and close the stream cleanly.
 */

import { describe, expect, it, vi } from "vitest";
import { providerErrorApology, runAgentLoop, type AgentEvent } from "./agent-loop";
import {
  ChatRequest,
  ChatResponse,
  LlmProvider,
  ProviderError,
  StreamDelta,
} from "../llm";
import type {
  AgentExecutionRepository,
  AgentPlan,
  AgentPlanRepository,
} from "../repositories/verakion";
import type { VerakionContext, VerakionTool } from "./verakion-tools";
import { TOOL_REGISTRY } from "./verakion-tools";
import type { AuditService } from "@verakis/audit";

function throwingClient(kind: ProviderError["kind"]): LlmProvider {
  return {
    name: "throwing-test-client",
    models: ["test/model"],
    supportsTooling: () => true,
    available: () => true,
    async chat(_req: ChatRequest): Promise<ChatResponse> {
      throw new ProviderError({ kind, message: `simulated ${kind}`, provider: "throwing-test-client" });
    },
    // eslint-disable-next-line require-yield
    async *chatStream(_req: ChatRequest): AsyncGenerator<StreamDelta> {
      throw new ProviderError({ kind, message: `simulated ${kind}`, provider: "throwing-test-client" });
    },
    async healthCheck() {
      return { healthy: false, message: "stub" };
    },
  };
}

const NOOP_PLANS: AgentPlanRepository = {
  // The safety-net branch never persists a plan, so we can stub minimally.
  insert: async () => {
    throw new Error("not reachable");
  },
  get: async () => null,
  setStatus: async () => null,
  listForUser: async () => [],
  listForThread: async () => [],
} as unknown as AgentPlanRepository;

const FAKE_CTX = {
  c: {} as unknown,
  userId: "u-test",
  threadId: "t-test",
} as unknown as VerakionContext;

async function collect(it: AsyncGenerator<AgentEvent>): Promise<AgentEvent[]> {
  const out: AgentEvent[] = [];
  for await (const ev of it) out.push(ev);
  return out;
}

describe("runAgentLoop safety net", () => {
  it("yields error + final when the LLM throws ProviderError(quota_exceeded)", async () => {
    const events = await collect(
      runAgentLoop({
        client: throwingClient("quota_exceeded"),
        model: "test/model",
        systemPrompt: "system",
        initialUser: "hi",
        tools: [],
        ctx: FAKE_CTX,
        maxIterations: 3,
        plans: NOOP_PLANS,
      }),
    );
    const errorEv = events.find((e) => e.type === "error");
    const finalEv = events.find((e) => e.type === "final");
    expect(errorEv).toBeDefined();
    expect(finalEv).toBeDefined();
    if (finalEv && finalEv.type === "final") {
      expect(finalEv.iterations).toBeGreaterThanOrEqual(1);
      expect(finalEv.planIds).toEqual([]);
      expect(finalEv.tokensIn).toBe(0);
      expect(finalEv.tokensOut).toBe(0);
      expect(finalEv.text.toLowerCase()).toContain("quota");
    }
  });

  it("yields a deterministic apology for each ProviderError kind", async () => {
    const kinds: Array<ProviderError["kind"]> = [
      "rate_limited",
      "auth",
      "unavailable",
      "transient",
      "invalid_request",
      "context_too_large",
      "unknown",
    ];
    for (const kind of kinds) {
      const events = await collect(
        runAgentLoop({
          client: throwingClient(kind),
          model: "test/model",
          systemPrompt: "system",
          initialUser: "hi",
          tools: [],
          ctx: FAKE_CTX,
          maxIterations: 2,
          plans: NOOP_PLANS,
        }),
      );
      const finalEv = events.find((e) => e.type === "final");
      expect(finalEv, `final missing for ${kind}`).toBeDefined();
      if (finalEv && finalEv.type === "final") {
        expect(finalEv.text.length, `apology empty for ${kind}`).toBeGreaterThan(0);
      }
    }
  });
});

describe("providerErrorApology", () => {
  it("returns a quota-aware message for quota_exceeded", () => {
    const out = providerErrorApology(
      new ProviderError({ kind: "quota_exceeded", message: "402 insufficient credits" }),
    );
    expect(out.finalText).toMatch(/quota/i);
    expect(out.finalText).toMatch(/GEMINI_API_KEY/);
  });

  it("uses a generic apology for an unknown JS error", () => {
    const out = providerErrorApology(new Error("boom"));
    expect(out.finalText).toMatch(/unexpected/i);
    expect(out.finalText).toMatch(/boom/);
  });
});

// ===========================================================================
// Operator-mode auto-execution branch
// ===========================================================================

/**
 * Build a stub LlmProvider that emits exactly one tool_call on the first
 * iteration and then a plain text reply on the second. Captures the request
 * messages so tests can assert on what the LLM saw.
 */
function scriptedToolCallClient(toolName: string, args: Record<string, unknown>): LlmProvider {
  let call = 0;
  return {
    name: "scripted",
    models: ["test/model"],
    supportsTooling: () => true,
    available: () => true,
    async chat(_req: ChatRequest): Promise<ChatResponse> {
      call += 1;
      if (call === 1) {
        return {
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "tc-1",
                type: "function",
                function: { name: toolName, arguments: JSON.stringify(args) },
              },
            ],
          },
          finish_reason: "tool_calls",
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        };
      }
      return {
        message: { role: "assistant", content: "Done." },
        finish_reason: "stop",
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      };
    },
    async *chatStream(_req: ChatRequest): AsyncGenerator<StreamDelta> {
      throw new Error("not used in tests");
    },
    async healthCheck() {
      return { healthy: true };
    },
  };
}

/**
 * In-memory plan + execution + audit doubles. Tracks every call so tests
 * can assert that the loop went down the right branch.
 */
function makeInMemoryRepos(): {
  plans: AgentPlanRepository;
  executions: AgentExecutionRepository;
  audit: AuditService;
  state: {
    planInserts: number;
    statusTransitions: Array<{ id: string; status: string }>;
    executions: number;
    auditRows: Array<Record<string, unknown>>;
  };
} {
  const state = {
    planInserts: 0,
    statusTransitions: [] as Array<{ id: string; status: string }>,
    executions: 0,
    auditRows: [] as Array<Record<string, unknown>>,
  };
  let nextId = 1;
  const plans: AgentPlanRepository = {
    insert: async (p: {
      threadId: string;
      userId: string;
      toolName: string;
      arguments: Record<string, unknown>;
      preview: string;
      rationale?: string;
      confidence?: number;
      supporting?: string[];
      expectedImpact?: Record<string, unknown> | null;
    }) => {
      state.planInserts += 1;
      const id = `plan-${nextId++}`;
      return {
        id,
        threadId: p.threadId,
        messageId: null,
        userId: p.userId,
        toolName: p.toolName,
        arguments: p.arguments,
        preview: p.preview,
        rationale: p.rationale ?? "",
        confidence: p.confidence ?? 0,
        supporting: p.supporting ?? [],
        expectedImpact: p.expectedImpact ?? null,
        status: "proposed",
        decidedBy: null,
        decidedAt: null,
        decisionReason: null,
        createdAt: new Date().toISOString(),
      } as AgentPlan;
    },
    setStatus: async (id: string, status: string) => {
      state.statusTransitions.push({ id, status });
      return {
        id,
        status,
      } as unknown as AgentPlan;
    },
    get: async () => null,
    listForUser: async () => [],
    listForThread: async () => [],
  } as unknown as AgentPlanRepository;

  const executions: AgentExecutionRepository = {
    record: async (e: {
      planId: string;
      status: string;
      result: Record<string, unknown>;
      error: string | null;
      durationMs?: number | null;
      attempt: number;
    }) => {
      state.executions += 1;
      return {
        id: "exec-1",
        planId: e.planId,
        status: e.status,
        result: e.result,
        error: e.error,
        durationMs: e.durationMs ?? null,
        attempt: e.attempt,
        executedAt: new Date().toISOString(),
      };
    },
    listForPlan: async () => [],
  } as unknown as AgentExecutionRepository;

  const audit: AuditService = {
    record: async (row: Record<string, unknown>) => {
      state.auditRows.push(row);
    },
  } as unknown as AuditService;

  return { plans, executions, audit, state };
}

/**
 * Register a synthetic tool on the global registry for the duration of the
 * test. Returns a tear-down to restore. We use the registry rather than
 * mocking the loop's import so the dispatch path is the real one.
 */
function withRegisteredTool<T>(tool: VerakionTool, fn: () => Promise<T>): Promise<T> {
  const existed = TOOL_REGISTRY.get(tool.name);
  TOOL_REGISTRY.set(tool.name, tool);
  return fn().finally(() => {
    if (existed) TOOL_REGISTRY.set(tool.name, existed);
    else TOOL_REGISTRY.delete(tool.name);
  });
}

describe("runAgentLoop auto-execution", () => {
  it("when a tool has requiresApproval=false, executes it immediately and emits execution_result", async () => {
    let executeCalled = 0;
    const autoTool: VerakionTool = {
      name: "auto_test_tool",
      description: "Test auto-exec tool",
      requiresApproval: false,
      async plan(_ctx, args) {
        return {
          preview: "Would do the safe thing.",
          rationale: "user said so",
          confidence: 0,
          supporting: ["test"],
          arguments: args,
        };
      },
      async execute(_ctx, _args) {
        executeCalled += 1;
        return {
          ok: true,
          links: {
            inAppDraft: "/accounts/abc/outreach/123",
            account: "/accounts/abc",
          },
        };
      },
    };

    await withRegisteredTool(autoTool, async () => {
      const { plans, executions, audit, state } = makeInMemoryRepos();
      const events = await collect(
        runAgentLoop({
          client: scriptedToolCallClient("auto_test_tool", { accountId: "abc" }),
          model: "test/model",
          systemPrompt: "system",
          initialUser: "do the safe thing",
          tools: [],
          ctx: { c: {} as unknown, userId: "u-1", threadId: "t-1" } as unknown as VerakionContext,
          maxIterations: 3,
          plans,
          executions,
          audit,
        }),
      );

      const execEv = events.find((e) => e.type === "execution_result");
      expect(execEv, "execution_result missing").toBeDefined();
      if (execEv && execEv.type === "execution_result") {
        expect(execEv.toolName).toBe("auto_test_tool");
        expect(execEv.planId).toMatch(/^plan-/);
        expect(execEv.links.inAppDraft).toBe("/accounts/abc/outreach/123");
      }
      expect(executeCalled).toBe(1);
      expect(state.planInserts).toBe(1);
      // executing → autonomous transition
      const statuses = state.statusTransitions.map((s) => s.status);
      expect(statuses).toContain("executing");
      expect(statuses).toContain("autonomous");
      expect(state.executions).toBe(1);
      // audit row recorded with autonomous-equivalent shape
      expect(state.auditRows.length).toBe(1);
      const row = state.auditRows[0];
      expect((row.action as string)).toBe("verakion.plan.executed.auto_test_tool");
      expect(row.outcome).toBe("success");
      // tool_result text should include the link so the LLM can incorporate it
      const tr = events.find(
        (e) => e.type === "tool_result" && e.toolName === "auto_test_tool",
      );
      expect(tr, "tool_result missing").toBeDefined();
      if (tr && tr.type === "tool_result") {
        expect(tr.result).toMatch(/\/accounts\/abc\/outreach\/123/);
        expect(tr.planId).toMatch(/^plan-/);
      }
    });
  });

  it("when a tool has requiresApproval=true, creates a plan + yields tool_result with planId and does NOT execute", async () => {
    let executeCalled = 0;
    const gatedTool: VerakionTool = {
      name: "gated_test_tool",
      description: "Test gated tool",
      requiresApproval: true,
      async plan(_ctx, args) {
        return {
          preview: "Would do the destructive thing.",
          rationale: "needs human go-ahead",
          confidence: 0,
          supporting: ["test"],
          arguments: args,
        };
      },
      async execute() {
        executeCalled += 1;
        return { ok: true };
      },
    };

    await withRegisteredTool(gatedTool, async () => {
      const { plans, executions, audit, state } = makeInMemoryRepos();
      const events = await collect(
        runAgentLoop({
          client: scriptedToolCallClient("gated_test_tool", { accountId: "abc" }),
          model: "test/model",
          systemPrompt: "system",
          initialUser: "do the destructive thing",
          tools: [],
          ctx: { c: {} as unknown, userId: "u-1", threadId: "t-1" } as unknown as VerakionContext,
          maxIterations: 3,
          plans,
          executions,
          audit,
        }),
      );

      expect(executeCalled).toBe(0);
      expect(state.planInserts).toBe(1);
      expect(state.executions).toBe(0);
      // no execution_result event for the gated branch
      const execEv = events.find((e) => e.type === "execution_result");
      expect(execEv).toBeUndefined();
      // tool_result must carry a planId and the "awaiting approval" phrasing
      const tr = events.find(
        (e) => e.type === "tool_result" && e.toolName === "gated_test_tool",
      );
      expect(tr).toBeDefined();
      if (tr && tr.type === "tool_result") {
        expect(tr.planId).toMatch(/^plan-/);
        expect(tr.result.toLowerCase()).toMatch(/awaiting/);
      }
      // no audit row written by the loop in the gated path
      expect(state.auditRows.length).toBe(0);
    });
  });
});


describe("automatic schedule_call with a mock Google adapter", () => {
  async function book(mode?: string, busy = false, role = "cs_manager") {
    const { plans, executions, audit, state } = makeInMemoryRepos();
    const startTime = new Date(Date.now() + 86400000).toISOString();
    const endTime = new Date(Date.parse(startTime) + 1800000).toISOString();
    const insert = vi.fn().mockResolvedValue({ id: "call" });
    const ctx = { userId: "u", threadId: "t", c: {
      google: { status: async () => ({ connected: true }), getAccessToken: async () => "mock" },
      repos: {
        users: { get: async () => ({ role,enabled:true }) },
        settings: { get: async () => true },
        approvalPolicies: { resolve: async () => mode ? { mode } : null },
        accounts: { get: async () => ({ id: "a", name: "Test", mrr: 0 }) },
        scores: { latest: async () => null }, scheduledCalls: { insert },
      },
    } } as unknown as VerakionContext;
    const fetchMock = vi.fn(async (url: URL | string) => {
      if (String(url).endsWith("freeBusy")) {
        return Response.json({ calendars: { primary: { busy: busy ? [{ start: startTime, end: endTime }] : [] } } });
      }
      return Response.json({ id: "event", start: { dateTime: startTime }, end: { dateTime: endTime } });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const events = await collect(runAgentLoop({
        client: scriptedToolCallClient("schedule_call", { accountId: "a", startTime, endTime }),
        initialUser: "Schedule a call", model: "test", systemPrompt: "test", tools: [],
        ctx, plans, executions, audit, maxIterations: 3,
      }));
      return { state, insert, fetchMock, events };
    } finally {
      vi.unstubAllGlobals();
    }
  }

  it("checks availability, creates one event and records the autonomous result without a review", async () => {
    const { state, insert, fetchMock } = await book();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ externalEventId: "event" }));
    expect(state.statusTransitions.map(s => s.status)).toEqual(["executing", "autonomous"]);
    expect(state.auditRows).toHaveLength(1);
  });

  it("only queues review if the policy requests it", async () => {
    const { state, fetchMock } = await book("always_require");
    expect(state.planInserts).toBe(1);
    expect(state.executions).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not book conflicting slots or bypass a block or a viewer role", async () => {
    const conflict = await book(undefined, true);
    expect(conflict.fetchMock).toHaveBeenCalledTimes(1);
    expect(conflict.insert).not.toHaveBeenCalled();
    expect((await book("block")).fetchMock).not.toHaveBeenCalled();
    expect((await book(undefined, false, "readonly")).fetchMock).not.toHaveBeenCalled();
  });
});
