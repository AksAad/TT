/**
 * OpenRouter implementation of the unified LlmProvider interface.
 *
 * Direct fetch-based implementation of the OpenAI-compatible chat-completions
 * protocol for OpenRouter. Every failure is translated into a typed
 * `ProviderError` (via classifyHttpError / classifyThrownError) so the
 * failover layer can decide intelligently between retry, switch-leg and
 * fail-fast. The body shape and streaming protocol are the canonical
 * OpenAI-compatible shape used by every other provider.
 *
 * The API key is never echoed in errors. Body excerpts are capped to 400
 * characters by the classifier helpers to keep upstream provider messages
 * from polluting logs.
 */

import {
  ChatRequest,
  ChatResponse,
  LlmProvider,
  ProviderError,
  StreamDelta,
  classifyHttpError,
  classifyThrownError,
} from "./provider";

const DEFAULT_MODELS = [
  "anthropic/claude-sonnet-4.5",
  "anthropic/claude-haiku-4.5",
  "anthropic/claude-3-5-sonnet",
];

export class OpenRouterProvider implements LlmProvider {
  readonly name = "openrouter";
  readonly models: string[];

  constructor(
    private readonly apiKey: string,
    private readonly baseUrl: string,
    private readonly referer: string = "https://verakis.local",
    models: string[] = DEFAULT_MODELS,
  ) {
    this.models = models;
  }

  supportsTooling(): boolean {
    return true;
  }

  available(): boolean {
    return this.apiKey.length > 0;
  }

  async chat(req: ChatRequest): Promise<ChatResponse> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({ ...req, stream: false }),
      });
    } catch (err) {
      throw classifyThrownError(err, this.name);
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw classifyHttpError({ status: res.status, body, provider: this.name });
    }
    let json: {
      choices: Array<{ message: ChatRequest["messages"][number]; finish_reason: string }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    try {
      json = await res.json();
    } catch (err) {
      throw new ProviderError({
        kind: "unknown",
        message: `Failed to parse OpenRouter response: ${(err as Error).message}`,
        provider: this.name,
      });
    }
    const choice = json.choices?.[0];
    if (!choice) {
      throw new ProviderError({
        kind: "unknown",
        message: "OpenRouter returned no choices",
        provider: this.name,
      });
    }
    return {
      message: choice.message,
      usage: json.usage,
      finish_reason: choice.finish_reason,
    };
  }

  async *chatStream(req: ChatRequest): AsyncGenerator<StreamDelta> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({ ...req, stream: true }),
      });
    } catch (err) {
      throw classifyThrownError(err, this.name);
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw classifyHttpError({ status: res.status, body, provider: this.name });
    }
    if (!res.body) {
      throw new ProviderError({
        kind: "transient",
        message: "OpenRouter stream had no body",
        provider: this.name,
      });
    }
    const decoder = new TextDecoder();
    let buf = "";
    const reader = res.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const raw of lines) {
        const line = raw.trim();
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (payload === "[DONE]") return;
        let evt: {
          choices?: Array<{
            delta?: {
              content?: string;
              tool_calls?: Array<{
                index: number;
                id?: string;
                function?: { name?: string; arguments?: string };
              }>;
            };
            finish_reason?: string | null;
          }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        try {
          evt = JSON.parse(payload);
        } catch {
          continue;
        }
        const ch = evt.choices?.[0];
        if (ch?.delta?.content) yield { contentDelta: ch.delta.content };
        if (ch?.delta?.tool_calls) {
          for (const tc of ch.delta.tool_calls) {
            yield {
              toolCallDelta: {
                index: tc.index,
                id: tc.id,
                nameDelta: tc.function?.name,
                argumentsDelta: tc.function?.arguments,
              },
            };
          }
        }
        if (ch?.finish_reason) yield { finishReason: ch.finish_reason };
        if (evt.usage) yield { usage: evt.usage };
      }
    }
  }

  async healthCheck(): Promise<{ healthy: boolean; message?: string }> {
    if (!this.available()) return { healthy: false, message: "no api key" };
    try {
      const res = await this.chat({
        model: this.models[0] ?? "anthropic/claude-haiku-4.5",
        messages: [
          { role: "system", content: "Reply with the single token: OK." },
          { role: "user", content: "ping" },
        ],
        max_tokens: 4,
        temperature: 0,
      });
      return { healthy: true, message: res.message.content?.slice(0, 40) ?? "ok" };
    } catch (err) {
      const e = err as ProviderError;
      return { healthy: false, message: e.message };
    }
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": this.referer,
      "X-Title": "Verakis",
    };
  }
}
