/**
 * Failover composite provider.
 *
 * Wraps a primary + fallback LlmProvider and turns the pair into a single
 * LlmProvider that behaves like a higher-availability one. The rules:
 *
 *   1. Try the primary. If it succeeds → return immediately.
 *   2. If the primary throws a ProviderError with retryable=true (transient,
 *      rate_limited, unavailable) → retry on the primary with exponential
 *      backoff. Default budget: 3 attempts on the primary (250 ms, 750 ms).
 *   3. If the primary throws a ProviderError with kind in
 *      {quota_exceeded, rate_limited, unavailable, auth} → skip remaining
 *      primary retries and FAILOVER to the fallback immediately. We treat
 *      "rate_limited" as failover-eligible because Verakion handles user
 *      requests in real time: a 60 s back-off would be worse than switching
 *      to a working secondary.
 *   4. If everything fails, re-raise the *most informative* ProviderError —
 *      preferring the fallback's error (it's the last one the user saw) and
 *      falling back to the primary's.
 *
 * Health check probes both providers concurrently with a 1-token "OK" prompt.
 * The current state (which provider is active, last failure timestamp per
 * provider) is exposed via getState() so the /api/v1/llm/health endpoint can
 * report it.
 *
 * Streaming has a subtlety: once a primary stream starts yielding bytes we
 * have already committed to it. We only failover the *stream* before the
 * first yielded delta. If the primary fails mid-stream the error propagates
 * to the caller — failing over mid-tool-call would corrupt the agent loop's
 * message history. This is the safe choice; the resulting outage is bounded
 * to a single user turn rather than poisoning the conversation.
 */

import {
  ChatRequest,
  ChatResponse,
  LlmProvider,
  ProviderError,
  ProviderErrorKind,
  StreamDelta,
  classifyThrownError,
} from "./provider";

export interface FailoverOptions {
  /** Max attempts on the primary (including the first try). Default 3. */
  maxAttempts?: number;
  /** Initial backoff in ms; doubles each retry. Default 250. */
  backoffBaseMs?: number;
  /** Structured log sink. Defaults to console.log with JSON. */
  log?: (line: Record<string, unknown>) => void;
  /** Test seam: override sleep. */
  sleep?: (ms: number) => Promise<void>;
  /**
   * Translate the request's `model` id before sending to the fallback. Required
   * when the primary and fallback do not share a model namespace — e.g. an
   * orchestrator that asks for "anthropic/claude-sonnet-4.5" cannot ask the
   * Gemini provider for the same id; it must be mapped to a model Gemini
   * actually serves. Identity by default.
   */
  mapModelForFallback?: (model: string) => string;
}

export interface ProviderHealth {
  provider: string;
  healthy: boolean | null; // null = unknown (never probed)
  lastSuccess: string | null;
  lastError: { kind: ProviderErrorKind; message: string; at: string } | null;
}

export interface FailoverState {
  primary: ProviderHealth;
  fallback: ProviderHealth;
  activeProvider: string;
}

/**
 * These error kinds skip remaining retries on the primary and switch to the
 * fallback immediately. The rationale per kind is in the file header.
 */
const FAILOVER_KINDS: ReadonlySet<ProviderErrorKind> = new Set([
  "quota_exceeded",
  "rate_limited",
  "unavailable",
  "auth",
]);

export class FailoverProvider implements LlmProvider {
  readonly name: string;
  readonly models: string[];

  private readonly maxAttempts: number;
  private readonly backoffBaseMs: number;
  private readonly log: (line: Record<string, unknown>) => void;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly mapModelForFallback: (model: string) => string;

  private primaryHealth: ProviderHealth;
  private fallbackHealth: ProviderHealth;
  private active: string;

  constructor(
    private readonly primary: LlmProvider,
    private readonly fallback: LlmProvider,
    opts: FailoverOptions = {},
  ) {
    this.name = `failover(${primary.name}->${fallback.name})`;
    this.models = Array.from(new Set([...primary.models, ...fallback.models]));
    this.maxAttempts = Math.max(1, opts.maxAttempts ?? 3);
    this.backoffBaseMs = Math.max(0, opts.backoffBaseMs ?? 250);
    this.log = opts.log ?? defaultLog;
    this.sleep = opts.sleep ?? defaultSleep;
    this.mapModelForFallback = opts.mapModelForFallback ?? ((m) => m);
    this.primaryHealth = freshHealth(primary.name);
    this.fallbackHealth = freshHealth(fallback.name);
    this.active = primary.name;
  }

  private fallbackRequest(req: ChatRequest): ChatRequest {
    const mapped = this.mapModelForFallback(req.model);
    if (mapped === req.model) return req;
    return { ...req, model: mapped };
  }

  supportsTooling(): boolean {
    return this.primary.supportsTooling() || this.fallback.supportsTooling();
  }

  available(): boolean {
    return this.primary.available() || this.fallback.available();
  }

  getState(): FailoverState {
    return {
      primary: { ...this.primaryHealth },
      fallback: { ...this.fallbackHealth },
      activeProvider: this.active,
    };
  }

  // ----- chat (buffered) ---------------------------------------------------

  async chat(req: ChatRequest): Promise<ChatResponse> {
    if (this.primary.available()) {
      const primaryResult = await this.tryWithRetries(this.primary, req);
      if ("response" in primaryResult) {
        this.recordSuccess(this.primaryHealth);
        this.active = this.primary.name;
        return primaryResult.response;
      }
      this.recordFailure(this.primaryHealth, primaryResult.error);
      // invalid_request and context_too_large are structural problems with
      // the request itself — failing over to a second provider would just
      // produce the same error from a different model. Re-raise immediately
      // so the caller can fix the input.
      if (
        primaryResult.error.kind === "invalid_request" ||
        primaryResult.error.kind === "context_too_large"
      ) {
        throw primaryResult.error;
      }
      // Fall through to fallback for failover-eligible / retryable errors.
    } else {
      this.log({ event: "primary_skipped", reason: "unavailable", provider: this.primary.name });
    }

    if (!this.fallback.available()) {
      throw this.primaryHealth.lastError
        ? new ProviderError({
            kind: this.primaryHealth.lastError.kind,
            message: `Primary failed (${this.primaryHealth.lastError.message}); fallback ${this.fallback.name} not configured`,
            provider: this.name,
          })
        : new ProviderError({
            kind: "unavailable",
            message: `No provider available`,
            provider: this.name,
          });
    }

    this.active = this.fallback.name;
    const fbReq = this.fallbackRequest(req);
    this.log({
      event: "failover",
      from: this.primary.name,
      to: this.fallback.name,
      remapped_model: fbReq.model !== req.model ? `${req.model} -> ${fbReq.model}` : undefined,
    });
    const fallbackResult = await this.tryWithRetries(this.fallback, fbReq);
    if ("response" in fallbackResult) {
      this.recordSuccess(this.fallbackHealth);
      return fallbackResult.response;
    }
    this.recordFailure(this.fallbackHealth, fallbackResult.error);
    throw fallbackResult.error;
  }

  // ----- chat (streaming) -------------------------------------------------

  async *chatStream(req: ChatRequest): AsyncGenerator<StreamDelta> {
    // Streaming failover is "pre-first-byte" only. Once the primary has
    // yielded any delta we are committed; failing over mid-stream would
    // append a partial assistant message to the agent loop's history.
    if (this.primary.available()) {
      const result = await this.openStreamWithRetries(this.primary, req);
      if (result.ok) {
        this.recordSuccess(this.primaryHealth);
        this.active = this.primary.name;
        try {
          for await (const delta of result.stream) {
            yield delta;
          }
          return;
        } catch (err) {
          const pe = classifyThrownError(err, this.primary.name);
          this.recordFailure(this.primaryHealth, pe);
          throw pe;
        }
      }
      this.recordFailure(this.primaryHealth, result.error);
      if (
        result.error.kind === "invalid_request" ||
        result.error.kind === "context_too_large"
      ) {
        throw result.error;
      }
    } else {
      this.log({ event: "primary_skipped", reason: "unavailable", provider: this.primary.name });
    }

    if (!this.fallback.available()) {
      throw this.primaryHealth.lastError
        ? new ProviderError({
            kind: this.primaryHealth.lastError.kind,
            message: `Primary stream failed (${this.primaryHealth.lastError.message}); fallback ${this.fallback.name} not configured`,
            provider: this.name,
          })
        : new ProviderError({
            kind: "unavailable",
            message: "No provider available",
            provider: this.name,
          });
    }

    this.active = this.fallback.name;
    const fbReq = this.fallbackRequest(req);
    this.log({
      event: "failover_stream",
      from: this.primary.name,
      to: this.fallback.name,
      remapped_model: fbReq.model !== req.model ? `${req.model} -> ${fbReq.model}` : undefined,
    });
    const fb = await this.openStreamWithRetries(this.fallback, fbReq);
    if (!fb.ok) {
      this.recordFailure(this.fallbackHealth, fb.error);
      throw fb.error;
    }
    this.recordSuccess(this.fallbackHealth);
    try {
      for await (const delta of fb.stream) {
        yield delta;
      }
    } catch (err) {
      const pe = classifyThrownError(err, this.fallback.name);
      this.recordFailure(this.fallbackHealth, pe);
      throw pe;
    }
  }

  async healthCheck(): Promise<{ healthy: boolean; message?: string }> {
    const [p, f] = await Promise.all([
      this.primary.healthCheck(),
      this.fallback.healthCheck(),
    ]);
    if (p.healthy) {
      this.primaryHealth.healthy = true;
      this.primaryHealth.lastSuccess = nowIso();
    } else {
      this.primaryHealth.healthy = false;
      this.primaryHealth.lastError = {
        kind: "unavailable",
        message: p.message ?? "unhealthy",
        at: nowIso(),
      };
    }
    if (f.healthy) {
      this.fallbackHealth.healthy = true;
      this.fallbackHealth.lastSuccess = nowIso();
    } else {
      this.fallbackHealth.healthy = false;
      this.fallbackHealth.lastError = {
        kind: "unavailable",
        message: f.message ?? "unhealthy",
        at: nowIso(),
      };
    }
    return {
      healthy: p.healthy || f.healthy,
      message: p.healthy ? `primary ${this.primary.name} ok` : `fallback ${this.fallback.name} ok=${f.healthy}`,
    };
  }

  // ---------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------

  /**
   * Try `provider.chat(req)` up to `maxAttempts` times with exponential
   * backoff, stopping early if the error kind triggers immediate failover.
   * Returns either a successful response or the last (most relevant) error.
   */
  private async tryWithRetries(
    provider: LlmProvider,
    req: ChatRequest,
  ): Promise<{ response: ChatResponse } | { error: ProviderError }> {
    let lastError: ProviderError | null = null;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      try {
        const response = await provider.chat(req);
        if (attempt > 1) {
          this.log({
            event: "retry_succeeded",
            provider: provider.name,
            attempt,
          });
        }
        return { response };
      } catch (err) {
        const pe = err instanceof ProviderError ? err : classifyThrownError(err, provider.name);
        lastError = pe;
        this.log({
          event: "provider_error",
          provider: provider.name,
          attempt,
          kind: pe.kind,
          status: pe.status,
          message: pe.message.slice(0, 200),
        });

        // Hard failover candidates: skip remaining primary retries.
        if (FAILOVER_KINDS.has(pe.kind)) {
          return { error: pe };
        }
        // Non-retryable error (invalid_request, context_too_large) — abandon.
        if (!pe.retryable) return { error: pe };
        // Retryable — backoff and try again unless we've burned the budget.
        if (attempt < this.maxAttempts) {
          const delay = this.backoffBaseMs * Math.pow(3, attempt - 1);
          await this.sleep(delay);
        }
      }
    }
    return { error: lastError ?? new ProviderError({ kind: "unknown", message: "exhausted retries", provider: provider.name }) };
  }

  /**
   * Open a stream with the same retry semantics as `tryWithRetries`. The
   * stream is only considered "open" once the underlying generator yields
   * its first item OR returns cleanly; if the first .next() rejects, that
   * is treated as a connection failure and is retryable.
   *
   * We probe by calling `next()` once. If it resolves, we re-attach the
   * already-fetched first delta in front of the live generator via a small
   * wrapper. This is correct because async generators yield in the order
   * .next() is called.
   */
  private async openStreamWithRetries(
    provider: LlmProvider,
    req: ChatRequest,
  ): Promise<{ ok: true; stream: AsyncGenerator<StreamDelta> } | { ok: false; error: ProviderError }> {
    let lastError: ProviderError | null = null;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      const gen = provider.chatStream(req);
      try {
        const first = await gen.next();
        return { ok: true, stream: prependFirst(gen, first) };
      } catch (err) {
        const pe = err instanceof ProviderError ? err : classifyThrownError(err, provider.name);
        lastError = pe;
        this.log({
          event: "provider_stream_error",
          provider: provider.name,
          attempt,
          kind: pe.kind,
          status: pe.status,
          message: pe.message.slice(0, 200),
        });
        if (FAILOVER_KINDS.has(pe.kind)) return { ok: false, error: pe };
        if (!pe.retryable) return { ok: false, error: pe };
        if (attempt < this.maxAttempts) {
          const delay = this.backoffBaseMs * Math.pow(3, attempt - 1);
          await this.sleep(delay);
        }
      }
    }
    return { ok: false, error: lastError ?? new ProviderError({ kind: "unknown", message: "exhausted retries", provider: provider.name }) };
  }

  private recordSuccess(h: ProviderHealth): void {
    h.healthy = true;
    h.lastSuccess = nowIso();
  }

  private recordFailure(h: ProviderHealth, err: ProviderError): void {
    h.healthy = false;
    h.lastError = { kind: err.kind, message: err.message.slice(0, 300), at: nowIso() };
  }
}

async function* prependFirst(
  gen: AsyncGenerator<StreamDelta>,
  first: IteratorResult<StreamDelta>,
): AsyncGenerator<StreamDelta> {
  if (!first.done) yield first.value;
  while (true) {
    const n = await gen.next();
    if (n.done) return;
    yield n.value;
  }
}

function freshHealth(name: string): ProviderHealth {
  return { provider: name, healthy: null, lastSuccess: null, lastError: null };
}

function nowIso(): string {
  return new Date().toISOString();
}

function defaultLog(line: Record<string, unknown>): void {
  // Structured single-line JSON so downstream log shippers can parse it.
  // Falls back to console.log because the Fastify pino logger is not in
  // scope here — callers can inject their own via `opts.log`.
  // eslint-disable-next-line no-console
  console.log(JSON.stringify({ scope: "llm.failover", ...line }));
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
