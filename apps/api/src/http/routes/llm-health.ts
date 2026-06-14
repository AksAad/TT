/**
 * GET /api/v1/llm/health
 *
 * Exposes the failover provider's view of upstream LLM health. The response
 * shape is intentionally aligned with the existing /api/v1/connector-health
 * pattern so the dashboard can render it the same way. When the configured
 * provider is a single (non-failover) provider — e.g. only OpenRouter is set
 * — the `fallback` block reports `provider: null` and `healthy: null`.
 *
 * This endpoint actively probes both legs with a 1-token "OK" prompt; that's
 * the only way to confirm credentials are still valid without waiting for a
 * user request to fail. The probe is cheap on the wire (sub-100 tokens) and
 * the route is rate-limited by virtue of being behind the same auth hook as
 * the rest of /api/v1.
 */

import type { FastifyInstance } from "fastify";
import type { Container } from "../../container";
import {
  buildLlmProvider,
  FailoverProvider,
  type LlmProvider,
} from "../../llm";

interface LegHealth {
  provider: string | null;
  healthy: boolean | null;
  lastSuccess: string | null;
  lastError: { kind: string; message: string; at: string } | null;
}

interface HealthResponse {
  primary: LegHealth;
  fallback: LegHealth;
  activeProvider: string;
}

export function registerLlmHealthRoutes(app: FastifyInstance, c: Container): void {
  app.get("/api/v1/llm/health", async () => {
    const provider = buildLlmProvider(c.config);

    if (provider instanceof FailoverProvider) {
      // Side-effect: this refreshes the FailoverProvider's internal state so
      // subsequent /llm/health calls see freshly-probed values.
      await provider.healthCheck();
      const state = provider.getState();
      const out: HealthResponse = {
        primary: state.primary,
        fallback: state.fallback,
        activeProvider: state.activeProvider,
      };
      return out;
    }

    // Single-provider configuration — probe once, report no fallback.
    return await probeSingle(provider);
  });
}

async function probeSingle(provider: LlmProvider): Promise<HealthResponse> {
  const res = await provider.healthCheck();
  return {
    primary: {
      provider: provider.name,
      healthy: res.healthy,
      lastSuccess: res.healthy ? new Date().toISOString() : null,
      lastError: res.healthy
        ? null
        : { kind: "unavailable", message: res.message ?? "unhealthy", at: new Date().toISOString() },
    },
    fallback: {
      provider: null,
      healthy: null,
      lastSuccess: null,
      lastError: null,
    },
    activeProvider: provider.name,
  };
}
