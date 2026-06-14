/**
 * Generation orchestrators.
 *
 * Each generator builds an explicit prompt context, hands it to either
 *   (a) the live LLM chat client (OpenRouter / Gemini failover, injected from
 *       apps/api), OR
 *   (b) the legacy `AIProvider` (currently DeterministicProvider) as a final
 *       offline fallback when no LLM is configured or both upstream legs
 *       have failed.
 *
 * The same JSON context is also persisted as `reasoningInputs` for AI
 * transparency, alongside `promptVersion` and `modelVersion` so every
 * artifact is traceable to the exact prompt + model that produced it.
 */

import { AIProvider, Account, SignalContribution, getSignalType } from "@verakis/core";
import { ContextContribution, embedContext, formatMetric } from "./context";
import type { LlmChatClient, LlmChatMessage } from "./llm-client";

interface RiskScoreSummary {
  score: number;
  category: string;
  primaryRiskFactor: string;
  contributions: SignalContribution[];
}

function toContextContributions(
  contributions: SignalContribution[],
  previousValues?: Record<string, number>,
): ContextContribution[] {
  return contributions.map((c) => ({
    signalType: c.signalType,
    label: c.label,
    value: c.rawValue,
    previousValue: c.previousValue ?? previousValues?.[c.signalType] ?? null,
    unit: getSignalType(c.signalType)?.unit ?? "count",
    category: getSignalType(c.signalType)?.category,
    weightedContribution: c.weightedContribution,
  }));
}

/**
 * Stable per-account seed (FNV-1a, 32-bit). Used to ask the LLM for variation
 * "anchor #<seed>" in the prompt — same account always sees the same seed so
 * outputs are reproducible across reruns, but distinct accounts get distinct
 * anchors so a portfolio of drafts doesn't read like a mail-merge.
 */
function accountSeed(name: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// ---------------------------------------------------------------------------
// Prompt versioning
// ---------------------------------------------------------------------------

/**
 * Prompt versions are immutable strings. Any non-trivial wording change MUST
 * bump the version so audit rows can disambiguate "old prompt, new prompt"
 * historic regressions. Tied to the artifact kind, not to the provider.
 */
export const PROMPT_VERSIONS = {
  narrative: "narrative.v2",
  outreach: "outreach.v2",
  counterfactual: "counterfactual.v2",
  briefing: "briefing.v1",
} as const;

const FALLBACK_MODEL_TAG = "deterministic-v1";

// ---------------------------------------------------------------------------
// Helpers — invoke either the live LLM client or the AIProvider fallback
// ---------------------------------------------------------------------------

interface InvocationContext {
  purpose: "narrative" | "counterfactual" | "outreach";
  system: string;
  prompt: string;
  /** Default model id for the live client; the failover layer may switch. */
  model: string;
  promptVersion: string;
  maxTokens?: number;
}

interface InvocationResult {
  text: string;
  generatedBy: string;
  modelVersion: string;
  promptVersion: string;
  /**
   * Whether the result was produced by the live LLM client or the
   * deterministic offline provider. Stamped onto `reasoningInputs` so
   * audit + UI layers can surface "this was a fallback" without having to
   * regex-parse `generatedBy`.
   */
  generationSource: "llm" | "deterministic_fallback";
}

/**
 * Try the live LLM first; on any failure (or when not configured) fall back
 * to the deterministic provider so generation never fails the request just
 * because the model is briefly down. Audit rows record the model that
 * actually produced the text via `modelVersion`.
 */
async function invoke(
  client: LlmChatClient | null,
  fallback: AIProvider,
  ctx: InvocationContext,
): Promise<InvocationResult> {
  if (client && client.available()) {
    const messages: LlmChatMessage[] = [
      { role: "system", content: ctx.system },
      { role: "user", content: ctx.prompt },
    ];
    try {
      const res = await client.chat({
        model: ctx.model,
        messages,
        max_tokens: ctx.maxTokens ?? 800,
        temperature: 0.6,
      });
      const text = (res.message.content ?? "").trim();
      if (text.length > 0) {
        return {
          text,
          generatedBy: `${client.name}:${ctx.model}`,
          modelVersion: ctx.model,
          promptVersion: ctx.promptVersion,
          generationSource: "llm",
        };
      }
      // Empty response → fall through to deterministic.
    } catch {
      // Live LLM failed (network, quota, etc.) — fall through.
    }
  }
  const det = await fallback.generate({
    purpose: ctx.purpose,
    system: ctx.system,
    prompt: ctx.prompt,
    maxTokens: ctx.maxTokens,
  });
  return {
    text: det.text,
    generatedBy: `${fallback.manifest.id}:${det.model}`,
    modelVersion: det.model || FALLBACK_MODEL_TAG,
    promptVersion: ctx.promptVersion,
    generationSource: "deterministic_fallback",
  };
}

// ---------------------------------------------------------------------------
// Narrative
// ---------------------------------------------------------------------------

export interface NarrativeGenerationInput {
  account: Account;
  riskScore: RiskScoreSummary;
  previousValues?: Record<string, number>;
}

export interface NarrativeGenerationResult {
  text: string;
  explanationConfidence: number;
  reasoningInputs: Record<string, unknown>;
  generatedBy: string;
  promptVersion: string;
  modelVersion: string;
}

const NARRATIVE_SYSTEM =
  "You write churn-risk explanations for Customer Success managers. " +
  "Reference actual metric values from the embedded context. No generic AI wording. " +
  "Confidence-based language — never certainty. 2-4 sentences. Plain English, no jargon.";

/**
 * Generator options:
 *   provider (legacy AIProvider, required) — used as the offline fallback.
 *   llm     (optional)                     — live failover-backed LLM client.
 *   model   (optional)                     — model id to ask the LLM for.
 *
 * Existing call sites that pass only the provider continue to work and
 * produce deterministic output.
 */
export interface GeneratorOptions {
  llm?: LlmChatClient | null;
  model?: string;
}

export class NarrativeGenerator {
  private readonly llm: LlmChatClient | null;
  private readonly model: string;

  constructor(
    private readonly provider: AIProvider,
    opts: GeneratorOptions = {},
  ) {
    this.llm = opts.llm ?? null;
    this.model = opts.model ?? "anthropic/claude-sonnet-4.5";
  }

  async generate(input: NarrativeGenerationInput): Promise<NarrativeGenerationResult> {
    const context: Record<string, unknown> = {
      accountName: input.account.name,
      score: input.riskScore.score,
      category: input.riskScore.category,
      primaryRiskFactor: input.riskScore.primaryRiskFactor,
      contributions: toContextContributions(input.riskScore.contributions, input.previousValues),
    };

    const result = await invoke(this.llm, this.provider, {
      purpose: "narrative",
      system: NARRATIVE_SYSTEM,
      prompt: `Explain this account's churn risk for its Customer Success manager.\n${embedContext(context)}`,
      model: this.model,
      promptVersion: PROMPT_VERSIONS.narrative,
      maxTokens: 320,
    });

    // Explanations grounded in trend data (previous values) are more reliable.
    const withTrend = input.riskScore.contributions.filter(
      (c) => c.previousValue !== null || input.previousValues?.[c.signalType] !== undefined,
    ).length;
    const explanationConfidence = Math.min(95, 70 + 5 * withTrend);

    return {
      text: result.text,
      explanationConfidence,
      reasoningInputs: {
        ...context,
        promptVersion: result.promptVersion,
        modelVersion: result.modelVersion,
        generation_source: result.generationSource,
      },
      generatedBy: result.generatedBy,
      promptVersion: result.promptVersion,
      modelVersion: result.modelVersion,
    };
  }
}

// ---------------------------------------------------------------------------
// Outreach
// ---------------------------------------------------------------------------

export interface OutreachGenerationInput {
  account: Account;
  riskScore: RiskScoreSummary;
  narrativeText: string;
  counterfactual?: { expectedImpact: string; currentState: string; targetState: string };
}

export interface OutreachGenerationResult {
  subject: string;
  body: string;
  reasoningInputs: Record<string, unknown>;
  generatedBy: string;
  promptVersion: string;
  modelVersion: string;
}

const OUTREACH_SYSTEM =
  "You draft a high-conviction, consultative retention email from a Customer Success partner to their customer. " +
  "Voice: persuasive and confident in the style of a top consultative sales leader — but the message is purely about customer retention and value realization, NOT a sales pitch. " +
  "Be direct, specific, and concrete; reference the customer's actual signals; lead with the value they are leaving on the table; close with a confident, no-fluff request for a 30-minute call. " +
  "STRICT BANS: no manipulation, no false urgency, no deception, no aggressive or hard-sell language, no fear tactics, no comparisons to competitors, no name-dropping. " +
  "NEVER mention internal risk scores, churn predictions, or that the account is being monitored. " +
  "Use the per-account variation seed embedded in the context to choose distinct opening, subject, and closing wording each time — drafts for two accounts must feel materially different. " +
  "Respond in exactly this format: first line 'Subject: <subject>', then a blank line, then the email body.";

export class OutreachGenerator {
  private readonly llm: LlmChatClient | null;
  private readonly model: string;

  constructor(
    private readonly provider: AIProvider,
    opts: GeneratorOptions = {},
  ) {
    this.llm = opts.llm ?? null;
    this.model = opts.model ?? "anthropic/claude-sonnet-4.5";
  }

  async generate(input: OutreachGenerationInput): Promise<OutreachGenerationResult> {
    const top = toContextContributions(input.riskScore.contributions).slice(0, 5);
    const seed = accountSeed(input.account.name);
    const context: Record<string, unknown> = {
      accountName: input.account.name,
      championName: input.account.championName,
      industry: input.account.industry,
      planTier: input.account.planTier,
      mrr: input.account.mrr,
      renewalDate: input.account.renewalDate,
      riskScore: input.riskScore.score,
      riskCategory: input.riskScore.category,
      primaryRiskFactor: input.riskScore.primaryRiskFactor,
      // Top contributors only: the email should focus, not overwhelm. We keep
      // 5 so the LLM has more substrate for variation while still respecting
      // the deterministic-provider's "use only the top contributor" framing.
      contributions: top,
      narrative: input.narrativeText,
      counterfactual: input.counterfactual ?? null,
      variationSeed: seed,
    };

    const result = await invoke(this.llm, this.provider, {
      purpose: "outreach",
      system: OUTREACH_SYSTEM,
      prompt: `Draft a check-in email to this customer.\n${embedContext(context)}`,
      model: this.model,
      promptVersion: PROMPT_VERSIONS.outreach,
      maxTokens: 700,
    });

    const { subject, body } = parseSubjectBody(result.text, input.account.name);

    return {
      subject,
      body,
      reasoningInputs: {
        ...context,
        promptVersion: result.promptVersion,
        modelVersion: result.modelVersion,
        generation_source: result.generationSource,
      },
      generatedBy: result.generatedBy,
      promptVersion: result.promptVersion,
      modelVersion: result.modelVersion,
    };
  }
}

/** Parse "Subject: ...\n\n<body>" defensively; fall back to a safe subject. */
export function parseSubjectBody(text: string, accountName: string): { subject: string; body: string } {
  const match = text.match(/^\s*Subject:\s*(.+?)\r?\n\r?\n([\s\S]+)$/);
  if (match) {
    return { subject: match[1].trim(), body: match[2].trim() };
  }
  return { subject: `Checking in — ${accountName}`, body: text.trim() };
}

// ---------------------------------------------------------------------------
// Counterfactual narration
// ---------------------------------------------------------------------------

export interface CounterfactualLike {
  signalType: string;
  currentValue: number;
  targetValue: number;
  currentState: string;
  targetState: string;
  projectedScore: number;
  expectedImpact: string;
}

const COUNTERFACTUAL_SYSTEM =
  "You restate a churn-risk counterfactual in one or two plain-English sentences for a Customer Success manager. " +
  "Reference the actual values from the context. Confidence-based language — never certainty.";

export class CounterfactualNarrator {
  private readonly llm: LlmChatClient | null;
  private readonly model: string;

  constructor(
    private readonly provider: AIProvider,
    opts: GeneratorOptions = {},
  ) {
    this.llm = opts.llm ?? null;
    this.model = opts.model ?? "anthropic/claude-sonnet-4.5";
  }

  async narrate(cf: CounterfactualLike, account: Account): Promise<string> {
    const context: Record<string, unknown> = {
      accountName: account.name,
      signalType: cf.signalType,
      currentValue: cf.currentValue,
      targetValue: cf.targetValue,
      currentState: cf.currentState,
      targetState: cf.targetState,
      projectedScore: cf.projectedScore,
      expectedImpact: cf.expectedImpact,
      unit: getSignalType(cf.signalType)?.unit,
      label: getSignalType(cf.signalType)?.label,
    };
    const result = await invoke(this.llm, this.provider, {
      purpose: "counterfactual",
      system: COUNTERFACTUAL_SYSTEM,
      prompt: `Restate this counterfactual for the CS manager of ${account.name}.\n${embedContext(context)}`,
      model: this.model,
      promptVersion: PROMPT_VERSIONS.counterfactual,
      maxTokens: 200,
    });
    return result.text;
  }
}

export { formatMetric };
