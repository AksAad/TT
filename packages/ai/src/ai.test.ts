import { describe, expect, it, vi } from "vitest";
import { Account, SignalContribution, VerakisError } from "@verakis/core";
import {
  AnthropicProvider,
  CounterfactualNarrator,
  DeterministicProvider,
  NarrativeGenerator,
  OutreachGenerator,
  createAIProvider,
  parseSubjectBody,
} from "./index";

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: "acct-1",
    externalIds: {},
    name: "Acme Corp",
    industry: "SaaS",
    geography: "NA",
    planTier: "enterprise",
    contractSizeBand: "50k-250k",
    mrr: 12000,
    renewalDate: "2026-09-01",
    ownerUserId: "user-1",
    championName: "Dana Lee",
    nextQbrDate: null,
    createdAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    ...overrides,
  };
}

const contributions: SignalContribution[] = [
  {
    signalType: "feature_adoption_pct",
    label: "Feature Adoption",
    rawValue: 41,
    previousValue: 58,
    normalizedRisk: 0.59,
    weight: 0.4,
    weightedContribution: 23.6,
  },
  {
    signalType: "open_ticket_count",
    label: "Open Tickets",
    rawValue: 18,
    previousValue: null,
    normalizedRisk: 0.9,
    weight: 0.3,
    weightedContribution: 27,
  },
];

const riskScore = {
  score: 81,
  category: "red",
  primaryRiskFactor: "Open Tickets",
  contributions,
};

describe("NarrativeGenerator with DeterministicProvider", () => {
  it("references real account name, score, signal labels and values without network", async () => {
    const generator = new NarrativeGenerator(new DeterministicProvider());
    const result = await generator.generate({ account: makeAccount(), riskScore });

    expect(result.text).toContain("Acme Corp");
    expect(result.text).toContain("81");
    expect(result.text).toContain("Feature Adoption");
    expect(result.text).toContain("41%");
    expect(result.text).toContain("58%"); // previous value delta
    expect(result.text).toContain("Open Tickets");
    expect(result.text).toContain("18");
    expect(result.generatedBy).toBe("deterministic:deterministic-v1");
  });

  it("exposes the full prompt context as reasoningInputs", async () => {
    const generator = new NarrativeGenerator(new DeterministicProvider());
    const result = await generator.generate({ account: makeAccount(), riskScore });
    expect(result.reasoningInputs.accountName).toBe("Acme Corp");
    expect(result.reasoningInputs.score).toBe(81);
    expect(Array.isArray(result.reasoningInputs.contributions)).toBe(true);
  });

  it("raises explanation confidence with trend data, capped at 95", async () => {
    const generator = new NarrativeGenerator(new DeterministicProvider());
    const withTrend = await generator.generate({ account: makeAccount(), riskScore });
    // One contribution has a previousValue: 70 + 5 = 75.
    expect(withTrend.explanationConfidence).toBe(75);

    const manyTrends = await generator.generate({
      account: makeAccount(),
      riskScore: {
        ...riskScore,
        contributions: Array.from({ length: 10 }, (_, i) => ({ ...contributions[0], signalType: `s${i}` })),
      },
    });
    expect(manyTrends.explanationConfidence).toBe(95);
  });
});

describe("OutreachGenerator with DeterministicProvider", () => {
  it("produces an account-specific subject and a personalized body", async () => {
    const generator = new OutreachGenerator(new DeterministicProvider());
    const result = await generator.generate({
      account: makeAccount(),
      riskScore,
      narrativeText: "narrative",
      counterfactual: {
        expectedImpact: "If Open Tickets decreases from 18 to 9, projected churn risk decreases from 81 to 65.",
        currentState: "Open Tickets at 18",
        targetState: "Open Tickets at 9",
      },
    });

    expect(result.subject).toContain("Acme Corp");
    expect(result.body.length).toBeGreaterThan(50);
    expect(result.body).toContain("Dana Lee"); // addressed to the champion
    expect(result.body.toLowerCase()).toContain("open tickets"); // references the actual situation
    expect(result.generatedBy).toBe("deterministic:deterministic-v1");
  });

  it("never reveals internal risk scores to the customer", async () => {
    const generator = new OutreachGenerator(new DeterministicProvider());
    const result = await generator.generate({ account: makeAccount(), riskScore, narrativeText: "n" });
    const full = `${result.subject}\n${result.body}`.toLowerCase();
    expect(full).not.toContain("risk score");
    expect(full).not.toContain("churn");
    expect(full).not.toContain("81");
  });

  it("falls back to a safe subject when the provider ignores the format", () => {
    const parsed = parseSubjectBody("Just some prose without the expected format.", "Acme Corp");
    expect(parsed.subject).toBe("Checking in — Acme Corp");
    expect(parsed.body).toBe("Just some prose without the expected format.");
  });

  it("parses Subject/body format including CRLF", () => {
    const parsed = parseSubjectBody("Subject: Hello there\r\n\r\nBody text here.", "X");
    expect(parsed.subject).toBe("Hello there");
    expect(parsed.body).toBe("Body text here.");
  });
});

describe("CounterfactualNarrator with DeterministicProvider", () => {
  it("returns the expected impact statement", async () => {
    const narrator = new CounterfactualNarrator(new DeterministicProvider());
    const text = await narrator.narrate(
      {
        signalType: "feature_adoption_pct",
        currentValue: 41,
        targetValue: 71,
        currentState: "Feature Adoption at 41%",
        targetState: "Feature Adoption at 71%",
        projectedScore: 54,
        expectedImpact:
          "If Feature Adoption increases from 41% to 71%, projected churn risk decreases from 81 to 54.",
      },
      makeAccount(),
    );
    expect(text).toContain("41%");
    expect(text).toContain("71%");
    expect(text).toContain("54");
  });
});

describe("createAIProvider", () => {
  it("defaults to the deterministic provider", () => {
    expect(createAIProvider({ provider: "deterministic" }).manifest.id).toBe("deterministic");
    expect(createAIProvider({ provider: "anything-else" }).manifest.id).toBe("deterministic");
  });

  it("requires an API key for anthropic", () => {
    expect(() => createAIProvider({ provider: "anthropic" })).toThrowError(VerakisError);
    try {
      createAIProvider({ provider: "anthropic" });
    } catch (err) {
      expect((err as VerakisError).code).toBe("VALIDATION_ERROR");
    }
  });

  it("creates an anthropic provider when a key is supplied", () => {
    const provider = createAIProvider({ provider: "anthropic", anthropicApiKey: "sk-test", model: "claude-x" });
    expect(provider.manifest.id).toBe("anthropic");
  });
});

describe("AnthropicProvider", () => {
  const okResponse = {
    content: [{ type: "text", text: "Generated narrative." }],
    model: "claude-x",
    usage: { input_tokens: 42, output_tokens: 7 },
  };

  function mockFetch(status = 200, body: unknown = okResponse) {
    return vi.fn(async () =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
    ) as unknown as typeof fetch;
  }

  it("shapes the Messages API request correctly", async () => {
    const fetchImpl = mockFetch();
    const provider = new AnthropicProvider({
      apiKey: "sk-secret",
      model: "claude-x",
      baseUrl: "https://example.test",
      fetchImpl,
    });

    const result = await provider.generate({ purpose: "narrative", system: "sys", prompt: "user prompt", maxTokens: 99 });

    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://example.test/v1/messages");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("sk-secret");
    expect(headers["anthropic-version"]).toBe("2023-06-01");
    const payload = JSON.parse(init.body as string);
    expect(payload.model).toBe("claude-x");
    expect(payload.max_tokens).toBe(99);
    expect(payload.system).toBe("sys");
    expect(payload.messages).toEqual([{ role: "user", content: "user prompt" }]);

    expect(result.text).toBe("Generated narrative.");
    expect(result.model).toBe("claude-x");
    expect(result.inputTokens).toBe(42);
    expect(result.outputTokens).toBe(7);
  });

  it("defaults max_tokens to 1024", async () => {
    const fetchImpl = mockFetch();
    const provider = new AnthropicProvider({ apiKey: "k", model: "m", fetchImpl });
    await provider.generate({ purpose: "narrative", system: "s", prompt: "p" });
    const [, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string).max_tokens).toBe(1024);
  });

  it("throws a structured AI provider failure on non-200 without leaking the key", async () => {
    const provider = new AnthropicProvider({
      apiKey: "sk-very-secret",
      model: "m",
      fetchImpl: mockFetch(429, { error: "rate limited" }),
    });
    try {
      await provider.generate({ purpose: "narrative", system: "s", prompt: "p" });
      expect.unreachable("should have thrown");
    } catch (err) {
      const e = err as VerakisError;
      expect(e.code).toBe("AI_PROVIDER_FAILURE");
      expect(e.message).toContain("429");
      expect(JSON.stringify(e.toJSON())).not.toContain("sk-very-secret");
    }
  });

  it("throws a structured failure on network errors", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    const provider = new AnthropicProvider({ apiKey: "k", model: "m", fetchImpl });
    await expect(provider.generate({ purpose: "narrative", system: "s", prompt: "p" })).rejects.toMatchObject({
      code: "AI_PROVIDER_FAILURE",
    });
  });

  it("reports health based on a tiny generation", async () => {
    const healthy = new AnthropicProvider({ apiKey: "k", model: "m", fetchImpl: mockFetch() });
    expect((await healthy.healthCheck()).healthy).toBe(true);

    const unhealthy = new AnthropicProvider({ apiKey: "k", model: "m", fetchImpl: mockFetch(500, {}) });
    expect((await unhealthy.healthCheck()).healthy).toBe(false);
  });
});
