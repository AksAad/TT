import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  WORKSPACE_ID: z.string().uuid().optional(),
  DATABASE_URL: z.string().default("postgres://verakis:verakis@localhost:5432/verakis"),
  API_PORT: z.coerce.number().default(4000),
  API_HOST: z.string().default("0.0.0.0"),
  JWT_SECRET: z.string().min(16, "JWT_SECRET must be at least 16 characters").default("dev-only-secret-change-me"),
  JWT_EXPIRES_IN: z.string().default("8h"),
  AI_PROVIDER: z.string().default("deterministic"),
  ANTHROPIC_API_KEY: z.string().optional(),
  AI_NARRATIVE_MODEL: z.string().default("claude-sonnet-4-20250514"),
  OUTREACH_RISK_THRESHOLD: z.coerce.number().default(70),
  CRITICAL_RISK_THRESHOLD: z.coerce.number().default(80),
  MORNING_BRIEFING_CRON: z.string().default("0 6 * * *"),
  DRIFT_MONITOR_CRON: z.string().default("0 7 * * 1"),
  SEGMENT_HEALTH_CRON: z.string().default("0 8 * * 1"),
  QBR_PREP_CRON: z.string().default("0 */6 * * *"),
  ANOMALY_POLL_CRON: z.string().default("*/15 * * * *"),
  SCHEDULER_ENABLED: z.enum(["true", "false", "1", "0"]).default("true").transform((v) => v === "true" || v === "1"),
  NODE_ENV: z.string().default("development"),
  // Google OAuth (Calendar + Gmail). Empty means Google integration is disabled
  // and the UI falls back to mailto: / Teams deep-links per EP2/EP3.
  GOOGLE_CLIENT_ID: z.string().default(""),
  GOOGLE_CLIENT_SECRET: z.string().default(""),
  // Default points at THIS API server's callback route. Earlier the default
  // pointed at the SPA origin, which has no such route — Google would land on
  // the SPA index and the authorization code would be silently lost.
  GOOGLE_REDIRECT_URI: z.string().default("http://localhost:4000/api/v1/integrations/google/callback"),
  WEB_BASE_URL: z.string().default("http://localhost:3000"),
  // 32-byte AES key for OAuth refresh-token encryption at rest. Required in
  // production; a dev-only default lets local builds proceed without secret
  // management, but the loader below refuses this value when NODE_ENV=production.
  ENCRYPTION_KEY: z
    .string()
    .default("0".repeat(64)),
  // AI signature appended to every Gmail draft. CLAUDE.md mandates disclosure
  // of AI-assisted communications.
  AI_EMAIL_SIGNATURE: z
    .string()
    .default("this is an ai generated email by SageIT"),
  // Verakion v2 — OpenRouter-backed orchestrator + subagents.
  OPENROUTER_API_KEY: z.string().default(""),
  OPENROUTER_BASE_URL: z.string().default("https://openrouter.ai/api/v1"),
  VERAKION_ORCHESTRATOR_MODEL: z.string().default("anthropic/claude-sonnet-4.5"),
  VERAKION_SUBAGENT_MODEL: z.string().default("anthropic/claude-haiku-4.5"),
  VERAKION_MAX_AGENT_ITERATIONS: z.coerce.number().default(8),
  // Failover LLM stack — Gemini is the OpenAI-compatible fallback used when
  // OpenRouter is unavailable, rate-limited, or out of quota.
  GEMINI_API_KEY: z.string().default(""),
  VERAKION_FALLBACK_MODEL: z.string().default("google/gemini-2.5-flash"),
  LLM_RETRY_MAX_ATTEMPTS: z.coerce.number().default(3),
  LLM_BACKOFF_BASE_MS: z.coerce.number().default(250),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid configuration: ${issues}`);
  }
  if (env.NODE_ENV === "production" && parsed.data.JWT_SECRET === "dev-only-secret-change-me") {
    throw new Error("JWT_SECRET must be set explicitly in production");
  }
  if (env.NODE_ENV === "production" && parsed.data.ENCRYPTION_KEY === "0".repeat(64)) {
    throw new Error(
      "ENCRYPTION_KEY must be set explicitly in production (64 hex chars, 32 bytes)",
    );
  }
  return parsed.data;
}
