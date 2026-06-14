/**
 * Failover provider unit tests.
 *
 * Strategy: build two minimal in-memory LlmProvider stubs that throw scripted
 * ProviderErrors and assert the failover provider's decision tree on each
 * combination — does it retry transient failures, does it skip retries on
 * hard-failover errors, does it never retry a 401?
 */

import { describe, expect, it, vi } from "vitest";
import { FailoverProvider } from "./failover-provider";
import {
  ChatRequest,
  ChatResponse,
  LlmProvider,
  ProviderError,
  StreamDelta,
} from "./provider";

function makeStub(name: string, plan: Array<ChatResponse | ProviderError>): LlmProvider & { calls: number } {
  let i = 0;
  const stub: LlmProvider & { calls: number } = {
    name,
    models: [`${name}/test`],
    calls: 0,
    supportsTooling: () => true,
    available: () => true,
    async chat(_req: ChatRequest): Promise<ChatResponse> {
      stub.calls += 1;
      const next = plan[Math.min(i, plan.length - 1)];
      i += 1;
      if (next instanceof ProviderError) throw next;
      return next;
    },
    async *chatStream(_req: ChatRequest): AsyncGenerator<StreamDelta> {
      stub.calls += 1;
      const next = plan[Math.min(i, plan.length - 1)];
      i += 1;
      if (next instanceof ProviderError) throw next;
      yield { contentDelta: next.message.content ?? "" };
      yield { finishReason: next.finish_reason };
    },
    async healthCheck() {
      return { healthy: true };
    },
  };
  return stub;
}

function okResponse(text: string): ChatResponse {
  return {
    message: { role: "assistant", content: text },
    finish_reason: "stop",
    usage: { prompt_tokens: 1, completion_tokens: 1 },
  };
}

const REQ: ChatRequest = {
  model: "test/model",
  messages: [{ role: "user", content: "hi" }],
};

describe("FailoverProvider", () => {
  it("uses the primary when it succeeds on the first try", async () => {
    const primary = makeStub("p", [okResponse("primary ok")]);
    const fallback = makeStub("f", [okResponse("fallback ok")]);
    const fo = new FailoverProvider(primary, fallback, { sleep: vi.fn(async () => {}), log: () => {} });

    const res = await fo.chat(REQ);
    expect(res.message.content).toBe("primary ok");
    expect(primary.calls).toBe(1);
    expect(fallback.calls).toBe(0);
    expect(fo.getState().activeProvider).toBe("p");
  });

  it("fails over to the secondary on quota_exceeded WITHOUT retrying primary", async () => {
    const primary = makeStub("p", [
      new ProviderError({ kind: "quota_exceeded", message: "quota burned", status: 429, provider: "p" }),
    ]);
    const fallback = makeStub("f", [okResponse("from fallback")]);
    const fo = new FailoverProvider(primary, fallback, { sleep: vi.fn(async () => {}), log: () => {} });

    const res = await fo.chat(REQ);
    expect(res.message.content).toBe("from fallback");
    // Primary called exactly once — no retries on quota_exceeded.
    expect(primary.calls).toBe(1);
    expect(fallback.calls).toBe(1);
    const state = fo.getState();
    expect(state.activeProvider).toBe("f");
    expect(state.primary.healthy).toBe(false);
    expect(state.primary.lastError?.kind).toBe("quota_exceeded");
    expect(state.fallback.healthy).toBe(true);
  });

  it("retries the primary on a transient 503 and succeeds", async () => {
    const primary = makeStub("p", [
      new ProviderError({ kind: "transient", message: "upstream 503", status: 503, provider: "p" }),
      okResponse("recovered"),
    ]);
    const fallback = makeStub("f", [okResponse("unused fallback")]);
    const sleep = vi.fn(async () => {});
    const fo = new FailoverProvider(primary, fallback, { sleep, log: () => {} });

    const res = await fo.chat(REQ);
    expect(res.message.content).toBe("recovered");
    // 1 failed + 1 successful retry = 2 primary calls; no fallback call.
    expect(primary.calls).toBe(2);
    expect(fallback.calls).toBe(0);
    // Sleep was scheduled once between attempts.
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it("does NOT retry on a 401 auth error and fails over instead", async () => {
    const primary = makeStub("p", [
      new ProviderError({ kind: "auth", message: "bad key", status: 401, provider: "p" }),
    ]);
    const fallback = makeStub("f", [okResponse("ok fallback")]);
    const sleep = vi.fn(async () => {});
    const fo = new FailoverProvider(primary, fallback, { sleep, log: () => {} });

    const res = await fo.chat(REQ);
    expect(res.message.content).toBe("ok fallback");
    expect(primary.calls).toBe(1); // no retry
    expect(sleep).not.toHaveBeenCalled(); // no backoff between primary attempts
    expect(fo.getState().primary.lastError?.kind).toBe("auth");
  });

  it("propagates a non-retryable invalid_request error from the primary unchanged when fallback also fails", async () => {
    const primary = makeStub("p", [
      new ProviderError({ kind: "invalid_request", message: "bad json", status: 400, provider: "p" }),
    ]);
    // invalid_request is NOT in the failover-kind set; it should re-raise.
    const fallback = makeStub("f", [okResponse("never reached")]);
    const fo = new FailoverProvider(primary, fallback, { sleep: vi.fn(async () => {}), log: () => {} });

    await expect(fo.chat(REQ)).rejects.toThrow(/bad json/);
    expect(primary.calls).toBe(1);
    expect(fallback.calls).toBe(0);
  });

  it("budgets retries: bails after maxAttempts on the primary, then fails over", async () => {
    const primary = makeStub("p", [
      new ProviderError({ kind: "transient", message: "x", provider: "p" }),
      new ProviderError({ kind: "transient", message: "x", provider: "p" }),
      new ProviderError({ kind: "transient", message: "x", provider: "p" }),
    ]);
    const fallback = makeStub("f", [okResponse("rescue")]);
    const sleep = vi.fn(async () => {});
    const fo = new FailoverProvider(primary, fallback, { maxAttempts: 3, sleep, log: () => {} });

    const res = await fo.chat(REQ);
    expect(res.message.content).toBe("rescue");
    expect(primary.calls).toBe(3); // exhausted budget
    expect(fallback.calls).toBe(1);
  });
});
