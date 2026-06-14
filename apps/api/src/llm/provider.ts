/**
 * Unified LLM provider abstraction for Verakion.
 *
 * Why this exists:
 * --------------------------------------------------------------------------
 * The first iteration of Verakion only ever called OpenRouter, which meant a
 * single upstream quota exhaustion (or a regional Anthropic outage propagated
 * through OpenRouter) brought the orchestrator down. This module standardises
 * the LLM surface so every concrete vendor implementation (OpenRouter, Google
 * Gemini, the offline deterministic provider) can be composed behind a single
 * interface — and so a failover wrapper can switch between them transparently.
 *
 * Design goals:
 *   1. Standard OpenAI-style wire shape (ChatRequest / ChatResponse /
 *      StreamDelta) so the agent loop, orchestrator, and SSE route do not
 *      have to special-case providers. This is the canonical contract every
 *      concrete provider in `apps/api/src/llm/*-provider.ts` implements.
 *   2. Structured error taxonomy. Every failure must classify into a small,
 *      typed enum so the failover layer can decide intelligently — "retry
 *      transiently" vs. "switch to fallback immediately" vs. "fail fast".
 *      Plain Error strings break that decision boundary.
 *   3. Health check is a first-class method, not a side effect of a real
 *      request, so the /llm/health route can probe both legs of a failover
 *      pair without burning user-visible tokens.
 *   4. Tooling support is declarative — `supportsTooling()` lets callers
 *      decide whether to fall back to text-only prompting if the active
 *      provider cannot do OpenAI-style tool calls.
 */

// ---------------------------------------------------------------------------
// Wire types (OpenAI-compatible)
// ---------------------------------------------------------------------------

export interface Tool {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
  name?: string;
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  tools?: Tool[];
  tool_choice?:
    | "auto"
    | "none"
    | "required"
    | { type: "function"; function: { name: string } };
  max_tokens?: number;
  temperature?: number;
}

export interface ChatResponse {
  message: ChatMessage;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  finish_reason: "stop" | "tool_calls" | "length" | "content_filter" | string;
}

export interface StreamDelta {
  contentDelta?: string;
  toolCallDelta?: {
    index: number;
    id?: string;
    nameDelta?: string;
    argumentsDelta?: string;
  };
  finishReason?: string;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

// ---------------------------------------------------------------------------
// Error taxonomy
// ---------------------------------------------------------------------------

/**
 * Discrete failure modes. The failover layer reads `kind` + `retryable` to
 * pick a strategy: transient/rate_limited may retry; quota_exceeded/auth/
 * unavailable trigger an immediate switch to the secondary provider;
 * invalid_request never retries (it would just fail the same way).
 */
export type ProviderErrorKind =
  | "quota_exceeded"
  | "rate_limited"
  | "unavailable"
  | "context_too_large"
  | "transient"
  | "invalid_request"
  | "auth"
  | "unknown";

export interface ProviderErrorJSON {
  kind: ProviderErrorKind;
  retryable: boolean;
  message: string;
  status?: number;
  provider?: string;
}

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  readonly retryable: boolean;
  readonly status?: number;
  readonly provider?: string;

  constructor(opts: {
    kind: ProviderErrorKind;
    message: string;
    retryable?: boolean;
    status?: number;
    provider?: string;
  }) {
    super(opts.message);
    this.name = "ProviderError";
    this.kind = opts.kind;
    this.status = opts.status;
    this.provider = opts.provider;
    // Default retryability per kind, overridable explicitly.
    if (opts.retryable !== undefined) {
      this.retryable = opts.retryable;
    } else {
      this.retryable = defaultRetryable(opts.kind);
    }
  }

  toJSON(): ProviderErrorJSON {
    return {
      kind: this.kind,
      retryable: this.retryable,
      message: this.message,
      status: this.status,
      provider: this.provider,
    };
  }
}

function defaultRetryable(kind: ProviderErrorKind): boolean {
  switch (kind) {
    case "transient":
    case "rate_limited":
    case "unavailable":
      return true;
    case "quota_exceeded":
    case "context_too_large":
    case "invalid_request":
    case "auth":
    case "unknown":
      return false;
  }
}

/**
 * Classify an HTTP response from an LLM endpoint into a ProviderError.
 * The body is best-effort string content so vendor-specific JSON messages
 * (e.g. OpenRouter's `error.message`, Gemini's `error.status`) feed into a
 * consistent taxonomy regardless of upstream.
 *
 * Heuristics are intentionally conservative: when a 429 says "quota" we treat
 * it as a hard cap (immediate failover), but a generic 429 falls back to
 * rate-limited (retry-with-backoff).
 */
export function classifyHttpError(opts: {
  status: number;
  body: string;
  provider: string;
}): ProviderError {
  const { status, body, provider } = opts;
  const lower = body.toLowerCase();
  const looksLikeQuota =
    /quota|insufficient[_\s-]?quota|billing|credits?|payment/i.test(body);

  // 401/403 — credential issues. 403 with a "quota" hint is reclassified.
  if (status === 401) {
    return new ProviderError({
      kind: "auth",
      message: shorten(body) || "Authentication failed",
      status,
      provider,
    });
  }

  // 402 Payment Required — OpenRouter (and others) return this when the
  // account's credit balance is exhausted. This is the canonical failover
  // signal: the request is structurally fine, the provider is up, but this
  // tenant cannot make any more LLM calls until billing is restored. Without
  // this branch the 402 falls through into the generic 4xx "invalid_request"
  // case below, which is non-failover-eligible — Gemini would sit idle while
  // the user's request fails. Treat as quota_exceeded so FailoverProvider
  // immediately tries the secondary leg.
  if (status === 402) {
    return new ProviderError({
      kind: "quota_exceeded",
      message: shorten(body) || "Payment required / out of credits",
      status,
      provider,
    });
  }
  if (status === 403) {
    if (looksLikeQuota) {
      return new ProviderError({
        kind: "quota_exceeded",
        message: shorten(body) || "Quota exceeded",
        status,
        provider,
      });
    }
    return new ProviderError({
      kind: "auth",
      message: shorten(body) || "Forbidden",
      status,
      provider,
    });
  }

  // 429 — rate or quota. Disambiguate via body hint when possible.
  if (status === 429) {
    if (looksLikeQuota) {
      return new ProviderError({
        kind: "quota_exceeded",
        message: shorten(body) || "Quota exceeded",
        status,
        provider,
      });
    }
    return new ProviderError({
      kind: "rate_limited",
      message: shorten(body) || "Rate limited",
      status,
      provider,
    });
  }

  // 413 / 400 with "context length" hint → context too large.
  if (
    status === 413 ||
    (status === 400 && /context length|maximum.*tokens|too long/i.test(lower))
  ) {
    return new ProviderError({
      kind: "context_too_large",
      message: shorten(body) || "Context too large",
      status,
      provider,
    });
  }

  // Other 4xx — bad request shape. Never retry.
  if (status >= 400 && status < 500) {
    return new ProviderError({
      kind: "invalid_request",
      message: shorten(body) || `Invalid request (HTTP ${status})`,
      status,
      provider,
    });
  }

  // 503 explicitly means "service unavailable" — failover candidate.
  if (status === 503) {
    return new ProviderError({
      kind: "unavailable",
      message: shorten(body) || "Service unavailable",
      status,
      provider,
    });
  }

  // 5xx — transient. Retry then failover.
  if (status >= 500) {
    return new ProviderError({
      kind: "transient",
      message: shorten(body) || `Transient upstream error (HTTP ${status})`,
      status,
      provider,
    });
  }

  return new ProviderError({
    kind: "unknown",
    message: shorten(body) || `Unexpected status ${status}`,
    status,
    provider,
  });
}

/**
 * Classify a thrown JS error (typically from fetch) into a ProviderError.
 * Network failures (ECONNREFUSED, DNS, ETIMEDOUT) become `unavailable` so
 * the failover layer immediately reaches for the secondary provider rather
 * than burning retries on a dead host.
 */
export function classifyThrownError(err: unknown, provider: string): ProviderError {
  if (err instanceof ProviderError) return err;
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  if (
    lower.includes("econnrefused") ||
    lower.includes("enotfound") ||
    lower.includes("etimedout") ||
    lower.includes("network") ||
    lower.includes("fetch failed")
  ) {
    return new ProviderError({
      kind: "unavailable",
      message: msg,
      provider,
    });
  }
  return new ProviderError({
    kind: "unknown",
    message: msg,
    provider,
  });
}

function shorten(s: string): string {
  return s.slice(0, 400);
}

// ---------------------------------------------------------------------------
// Provider interface
// ---------------------------------------------------------------------------

/**
 * The common contract for every LLM provider used by Verakion.
 * Implementations MUST translate upstream errors into ProviderError; raw
 * fetch errors leaking through would break the failover layer's decisions.
 */
export interface LlmProvider {
  /** Human-readable identifier, e.g. "openrouter" or "gemini". */
  readonly name: string;
  /** Models this provider knows how to route to. Informational only. */
  readonly models: string[];
  /** True when the underlying API supports OpenAI-format function tooling. */
  supportsTooling(): boolean;
  /** True when a usable API key (or equivalent) is configured. */
  available(): boolean;
  /** Buffered, non-streaming chat completion. */
  chat(req: ChatRequest): Promise<ChatResponse>;
  /** Streamed chat completion — async generator of incremental deltas. */
  chatStream(req: ChatRequest): AsyncGenerator<StreamDelta>;
  /**
   * Lightweight probe; should consume the smallest possible token budget.
   * Returns a boolean instead of throwing so callers can probe both legs of
   * a failover pair concurrently without try/catch.
   */
  healthCheck(): Promise<{ healthy: boolean; message?: string }>;
}
