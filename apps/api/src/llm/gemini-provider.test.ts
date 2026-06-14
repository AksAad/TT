/**
 * Gemini provider unit tests.
 *
 * Two concerns:
 *   1. Wire-format parsing — a 200 with OpenAI-compatible body becomes a
 *      ChatResponse with the same shape every other provider returns.
 *   2. Error classification — 429 → rate_limited, 403 → quota_exceeded when
 *      the body mentions quota, 503 → unavailable. The failover layer reads
 *      these `kind` values to choose its strategy, so getting them right is
 *      the whole point of this layer.
 */

import { describe, expect, it, vi } from "vitest";
import { GeminiProvider, stripProviderPrefix } from "./gemini-provider";
import { ProviderError } from "./provider";

function mockFetch(responses: Array<{ status: number; body: unknown }>): typeof fetch {
  let i = 0;
  return vi.fn(async () => {
    const next = responses[Math.min(i, responses.length - 1)];
    i += 1;
    const body = typeof next.body === "string" ? next.body : JSON.stringify(next.body);
    return new Response(body, { status: next.status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
}

describe("GeminiProvider.chat", () => {
  it("parses a successful response into a ChatResponse", async () => {
    const globalAny = globalThis as unknown as { fetch: typeof fetch };
    const original = globalAny.fetch;
    globalAny.fetch = mockFetch([
      {
        status: 200,
        body: {
          choices: [
            {
              message: { role: "assistant", content: "Hello there." },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 5, completion_tokens: 3 },
        },
      },
    ]);
    try {
      const p = new GeminiProvider("test-key");
      const res = await p.chat({
        model: "google/gemini-2.5-flash",
        messages: [{ role: "user", content: "hi" }],
      });
      expect(res.message.content).toBe("Hello there.");
      expect(res.finish_reason).toBe("stop");
      expect(res.usage?.prompt_tokens).toBe(5);
    } finally {
      globalAny.fetch = original;
    }
  });

  it("strips the google/ provider prefix when calling the bare endpoint", () => {
    expect(stripProviderPrefix("google/gemini-2.5-flash")).toBe("gemini-2.5-flash");
    expect(stripProviderPrefix("gemini-2.5-pro")).toBe("gemini-2.5-pro");
    expect(stripProviderPrefix("openai/gpt-4o")).toBe("gpt-4o");
  });

  it("does not surface the API key in error messages", async () => {
    const globalAny = globalThis as unknown as { fetch: typeof fetch };
    const original = globalAny.fetch;
    globalAny.fetch = mockFetch([{ status: 500, body: "upstream boom" }]);
    try {
      const p = new GeminiProvider("super-secret-key-123");
      await expect(
        p.chat({ model: "gemini-2.5-flash", messages: [{ role: "user", content: "x" }] }),
      ).rejects.toMatchObject({
        kind: "transient",
      });
      // Ensure the error never carries the secret in its message.
      try {
        await p.chat({ model: "gemini-2.5-flash", messages: [{ role: "user", content: "x" }] });
      } catch (err) {
        expect((err as Error).message).not.toContain("super-secret-key-123");
      }
    } finally {
      globalAny.fetch = original;
    }
  });
});

describe("Gemini error classification", () => {
  async function classify(status: number, body: unknown): Promise<ProviderError> {
    const globalAny = globalThis as unknown as { fetch: typeof fetch };
    const original = globalAny.fetch;
    globalAny.fetch = mockFetch([{ status, body }]);
    try {
      const p = new GeminiProvider("test-key");
      try {
        await p.chat({ model: "gemini-2.5-flash", messages: [{ role: "user", content: "x" }] });
        throw new Error("expected throw");
      } catch (err) {
        return err as ProviderError;
      }
    } finally {
      globalAny.fetch = original;
    }
  }

  it("classifies 429 as rate_limited (retryable)", async () => {
    const err = await classify(429, "Too many requests");
    expect(err.kind).toBe("rate_limited");
    expect(err.retryable).toBe(true);
  });

  it("classifies 429 with quota hint as quota_exceeded (failover, NOT retry)", async () => {
    const err = await classify(429, "You have exceeded your quota for this billing period.");
    expect(err.kind).toBe("quota_exceeded");
    expect(err.retryable).toBe(false);
  });

  it("classifies 403 with quota hint as quota_exceeded", async () => {
    const err = await classify(403, "Insufficient quota — please add billing credits.");
    expect(err.kind).toBe("quota_exceeded");
  });

  it("classifies 402 Payment Required as quota_exceeded (canonical failover signal)", async () => {
    // OpenRouter returns 402 with a 'requires more credits' body when the
    // account balance is exhausted. The failover layer must engage the
    // secondary leg — that's the whole point of having one. Without this
    // case the 402 falls into the generic 4xx invalid_request bucket and
    // Gemini sits idle while user requests fail. Regression test.
    const err = await classify(402, "402 This request requires more credits, or fewer max_tokens.");
    expect(err.kind).toBe("quota_exceeded");
    expect(err.retryable).toBe(false);
  });

  it("classifies 403 without quota hint as auth", async () => {
    const err = await classify(403, "Forbidden: invalid credentials");
    expect(err.kind).toBe("auth");
    expect(err.retryable).toBe(false);
  });

  it("classifies 503 as unavailable", async () => {
    const err = await classify(503, "Service unavailable");
    expect(err.kind).toBe("unavailable");
    // unavailable is in the FAILOVER set; failover layer skips primary retries.
    expect(err.retryable).toBe(true);
  });

  it("classifies 400 with 'context length' hint as context_too_large", async () => {
    const err = await classify(400, "Request exceeds maximum context length of 200000 tokens");
    expect(err.kind).toBe("context_too_large");
    expect(err.retryable).toBe(false);
  });

  it("classifies generic 400 as invalid_request (no retry, no failover)", async () => {
    const err = await classify(400, "Bad request: malformed JSON");
    expect(err.kind).toBe("invalid_request");
    expect(err.retryable).toBe(false);
  });

  it("classifies 500 as transient (retry then failover)", async () => {
    const err = await classify(500, "Internal server error");
    expect(err.kind).toBe("transient");
    expect(err.retryable).toBe(true);
  });
});
