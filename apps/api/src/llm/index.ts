/**
 * Public LLM module barrel + provider factory.
 *
 * `buildLlmProvider(config)` is the single place where Verakion decides which
 * concrete LLM provider stack to use. It collapses the three configurations
 * the rest of the app needs to know about into one branch:
 *
 *   - GEMINI_API_KEY + OPENROUTER_API_KEY → failover(OpenRouter → Gemini)
 *   - OPENROUTER_API_KEY only             → OpenRouter alone
 *   - GEMINI_API_KEY only                 → Gemini alone
 *   - neither                             → an unconfigured OpenRouter
 *     wrapper that throws at call time (so the SSE route can detect it)
 *
 * Routes / services that need to know "is the system configured at all?"
 * should call `.available()` on the returned provider.
 */

import type { Config } from "../config";
import { OpenRouterProvider } from "./openrouter-provider";
import { GeminiProvider } from "./gemini-provider";
import { FailoverProvider } from "./failover-provider";
import type { LlmProvider } from "./provider";

export { OpenRouterProvider } from "./openrouter-provider";
export { GeminiProvider } from "./gemini-provider";
export { FailoverProvider } from "./failover-provider";
export type { FailoverOptions, FailoverState, ProviderHealth } from "./failover-provider";
export {
  ProviderError,
  classifyHttpError,
  classifyThrownError,
} from "./provider";
export type {
  LlmProvider,
  ChatRequest,
  ChatResponse,
  ChatMessage,
  StreamDelta,
  Tool,
  ProviderErrorKind,
  ProviderErrorJSON,
} from "./provider";

export function buildLlmProvider(config: Config): LlmProvider {
  const openrouter = new OpenRouterProvider(
    config.OPENROUTER_API_KEY,
    config.OPENROUTER_BASE_URL,
  );
  const gemini = config.GEMINI_API_KEY
    ? new GeminiProvider(config.GEMINI_API_KEY)
    : null;

  if (gemini && openrouter.available()) {
    return new FailoverProvider(openrouter, gemini, {
      maxAttempts: config.LLM_RETRY_MAX_ATTEMPTS,
      backoffBaseMs: config.LLM_BACKOFF_BASE_MS,
      // Primary (OpenRouter) speaks `anthropic/claude-sonnet-4.5` etc; Gemini
      // only knows its own catalogue. When we fail over we must remap the
      // model id, otherwise Gemini returns a 404 NOT_FOUND that bubbles up as
      // "invalid_request" and the safety-net apology fires for what should be
      // a successful fallback. Heuristic: sonnet/opus/pro-tier models map to
      // gemini-2.5-pro; everything else (haiku/flash/lite) maps to
      // gemini-2.5-flash. The default fallback model from config wins when no
      // other signal is present.
      mapModelForFallback: (model) => {
        if (model.startsWith("google/") || model.startsWith("gemini-")) return model;
        if (/sonnet|opus|-pro\b|\bpro\b/i.test(model)) return "google/gemini-2.5-pro";
        if (/haiku|flash|lite|mini/i.test(model)) return "google/gemini-2.5-flash";
        return config.VERAKION_FALLBACK_MODEL;
      },
    });
  }
  if (gemini && !openrouter.available()) {
    // Gemini is the only available leg; still wrap it in a degenerate failover
    // pair so the LlmProvider behaviour is identical and /llm/health reports
    // the same shape regardless of configuration.
    return new FailoverProvider(gemini, gemini, {
      maxAttempts: config.LLM_RETRY_MAX_ATTEMPTS,
      backoffBaseMs: config.LLM_BACKOFF_BASE_MS,
    });
  }
  return openrouter;
}
