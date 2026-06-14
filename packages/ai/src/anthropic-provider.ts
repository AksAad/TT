/**
 * Anthropic Messages API provider.
 *
 * The API key is held privately and is never logged, echoed, or included in
 * thrown errors. All failures surface as structured Errors.aiProviderFailure.
 */

import { AIGenerateRequest, AIGenerateResponse, AIProvider, Errors, HealthCheckResult, PluginManifest } from "@verakis/core";

const DEFAULT_BASE_URL = "https://api.anthropic.com";
const ANTHROPIC_VERSION = "2023-06-01";
const DEFAULT_MAX_TOKENS = 1024;

interface AnthropicMessagesResponse {
  content?: { type: string; text?: string }[];
  model?: string;
  usage?: { input_tokens?: number; output_tokens?: number };
}

export class AnthropicProvider implements AIProvider {
  manifest: PluginManifest = {
    id: "anthropic",
    name: "Anthropic Claude Provider",
    version: "1.0.0",
    author: "Verakis",
    kind: "ai-provider",
    capabilities: ["generate"],
  };

  private readonly apiKey: string;
  private readonly model: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: { apiKey: string; model: string; baseUrl?: string; fetchImpl?: typeof fetch }) {
    this.apiKey = opts.apiKey;
    this.model = opts.model;
    this.baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "");
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async generate(req: AIGenerateRequest): Promise<AIGenerateResponse> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/v1/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": this.apiKey,
          "anthropic-version": ANTHROPIC_VERSION,
        },
        body: JSON.stringify({
          model: this.model,
          max_tokens: req.maxTokens ?? DEFAULT_MAX_TOKENS,
          system: req.system,
          messages: [{ role: "user", content: req.prompt }],
        }),
      });
    } catch (err) {
      throw Errors.aiProviderFailure("anthropic", err instanceof Error ? err.message : "network error");
    }

    if (response.status !== 200) {
      // Response bodies can contain diagnostics but never our credentials.
      const body = await response.text().catch(() => "");
      throw Errors.aiProviderFailure("anthropic", `HTTP ${response.status}: ${body.slice(0, 500)}`);
    }

    const data = (await response.json()) as AnthropicMessagesResponse;
    const text = (data.content ?? [])
      .filter((block) => block.type === "text" && typeof block.text === "string")
      .map((block) => block.text)
      .join("");

    return {
      text,
      model: data.model ?? this.model,
      inputTokens: data.usage?.input_tokens ?? this.tokenEstimate(req.system + req.prompt),
      outputTokens: data.usage?.output_tokens ?? this.tokenEstimate(text),
    };
  }

  async healthCheck(): Promise<HealthCheckResult> {
    try {
      await this.generate({ purpose: "narrative", system: "Reply with OK.", prompt: "Health check.", maxTokens: 8 });
      return { healthy: true, message: `Anthropic provider reachable (model ${this.model}).` };
    } catch (err) {
      return { healthy: false, message: err instanceof Error ? err.message : "Anthropic provider unreachable." };
    }
  }

  tokenEstimate(text: string): number {
    return Math.ceil(text.length / 4);
  }
}
