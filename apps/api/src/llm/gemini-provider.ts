/**
 * Google Gemini provider (via the OpenAI-compatible endpoint).
 *
 *   POST https://generativelanguage.googleapis.com/v1beta/openai/chat/completions
 *   Authorization: Bearer <GEMINI_API_KEY>
 *
 * Google exposes an OpenAI-shaped facade over the Gemini API specifically so
 * existing OpenAI/OpenRouter clients can target Gemini with minimal changes.
 * That makes Gemini a near drop-in fallback for OpenRouter inside Verakion.
 *
 * Known wart that this provider preserves:
 * --------------------------------------------------------------------------
 * When `tool_choice: "auto"` is set, Gemini sometimes returns a plain-text
 * assistant message even when a tool would be the more appropriate response.
 * That's by design on Google's side — they bias toward direct answers when
 * the prompt feels conversational. This is NOT an error, and the failover
 * layer must not retry it. We surface that response unchanged; the agent loop
 * already handles `finish_reason !== "tool_calls"` as a terminal text reply.
 *
 * Error classification:
 *   429 → rate_limited (retry) UNLESS the body mentions quota/credits, then
 *         quota_exceeded (immediate failover — retry would hit the same cap)
 *   403 → auth (or quota_exceeded when body says quota)
 *   503 → unavailable
 *   5xx → transient
 *   4xx → invalid_request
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

const DEFAULT_BASE_URL =
  "https://generativelanguage.googleapis.com/v1beta/openai";

const DEFAULT_MODELS = ["google/gemini-2.5-flash", "google/gemini-2.5-pro"];

export class GeminiProvider implements LlmProvider {
  readonly name = "gemini";
  readonly models: string[];
  private readonly baseUrl: string;

  constructor(
    private readonly apiKey: string,
    opts: { baseUrl?: string; models?: string[] } = {},
  ) {
    this.baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "");
    this.models = opts.models ?? DEFAULT_MODELS;
  }

  supportsTooling(): boolean {
    return true;
  }

  available(): boolean {
    return this.apiKey.length > 0;
  }

  async chat(req: ChatRequest): Promise<ChatResponse> {
    // Gemini's OpenAI-compatible endpoint expects bare model ids (no provider
    // prefix). We strip the optional "google/" prefix so callers can pass the
    // same prefixed ids they use elsewhere.
    const payload = {
      ...req,
      model: stripProviderPrefix(req.model),
      stream: false,
    };
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify(payload),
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
        message: `Failed to parse Gemini response: ${(err as Error).message}`,
        provider: this.name,
      });
    }
    const choice = json.choices?.[0];
    if (!choice) {
      throw new ProviderError({
        kind: "unknown",
        message: "Gemini returned no choices",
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
    const payload = {
      ...req,
      model: stripProviderPrefix(req.model),
      stream: true,
    };
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify(payload),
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
        message: "Gemini stream had no body",
        provider: this.name,
      });
    }

    // Gemini emits the same SSE shape as OpenAI / OpenRouter — `data:` lines
    // with a JSON delta and a terminal `data: [DONE]`. The decoder logic is
    // intentionally identical to the OpenRouter implementation so the two
    // providers behave the same in the agent loop.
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
        const data = line.slice(5).trim();
        if (data === "[DONE]") return;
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
          evt = JSON.parse(data);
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
        model: this.models[0] ?? "gemini-2.5-flash",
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
    };
  }
}

/**
 * Gemini's OpenAI-compatible endpoint expects the bare model id. We accept
 * the "google/" prefix (which OpenRouter uses) so consumers don't have to
 * branch on which provider is active.
 */
export function stripProviderPrefix(model: string): string {
  const slash = model.indexOf("/");
  if (slash === -1) return model;
  return model.slice(slash + 1);
}
