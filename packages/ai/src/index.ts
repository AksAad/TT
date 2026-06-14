export { DeterministicProvider } from "./deterministic-provider";
export { AnthropicProvider } from "./anthropic-provider";
export { createAIProvider } from "./factory";
export {
  NarrativeGenerator,
  OutreachGenerator,
  CounterfactualNarrator,
  parseSubjectBody,
  PROMPT_VERSIONS,
} from "./generators";
export type {
  NarrativeGenerationInput,
  NarrativeGenerationResult,
  OutreachGenerationInput,
  OutreachGenerationResult,
  CounterfactualLike,
  GeneratorOptions,
} from "./generators";
export {
  BriefingGenerator,
  buildDeterministicBriefing,
  describeDate,
  detectHolidays,
} from "./briefing-generator";
export type {
  BriefingGenerationInput,
  BriefingGenerationResult,
  BriefingTopAccount,
  BriefingSessionDigest,
  DateMeta,
} from "./briefing-generator";
export { embedContext, extractContext, formatMetric } from "./context";
export type { ContextContribution } from "./context";
export type { LlmChatClient, LlmChatMessage, LlmChatRequest, LlmChatResponse } from "./llm-client";
