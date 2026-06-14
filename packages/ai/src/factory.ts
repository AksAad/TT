/**
 * AI provider factory. Selection is configuration-driven; "deterministic" is
 * the default and the safe fallback so generation never silently requires a
 * network dependency.
 */

import { AIProvider, Errors } from "@verakis/core";
import { AnthropicProvider } from "./anthropic-provider";
import { DeterministicProvider } from "./deterministic-provider";

const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-4-20250514";

export function createAIProvider(config: { provider: string; anthropicApiKey?: string; model?: string }): AIProvider {
  if (config.provider === "anthropic") {
    if (!config.anthropicApiKey) {
      throw Errors.validation("AI provider 'anthropic' requires anthropicApiKey", { provider: "anthropic" });
    }
    return new AnthropicProvider({ apiKey: config.anthropicApiKey, model: config.model ?? DEFAULT_ANTHROPIC_MODEL });
  }
  return new DeterministicProvider();
}
