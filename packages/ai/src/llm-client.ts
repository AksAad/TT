/**
 * Minimal structural LLM-client interface used by the live generators.
 *
 * Why a duplicate type?
 * --------------------------------------------------------------------------
 * `apps/api/src/llm/provider.ts` defines the rich LlmProvider interface
 * (chat/chatStream/health/tooling/etc.) used by the orchestrator. This
 * package CANNOT depend on `apps/api` — packages sit beneath apps in the
 * dependency graph. So we define the narrow chat-only shape the generators
 * actually need here. The apps/api `LlmProvider` is structurally compatible
 * because its `chat()` signature is identical — callers in apps/api can pass
 * their failover provider directly with no adapter.
 */

export interface LlmChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
}

export interface LlmChatRequest {
  model: string;
  messages: LlmChatMessage[];
  max_tokens?: number;
  temperature?: number;
}

export interface LlmChatResponse {
  message: { content: string | null };
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  finish_reason: string;
}

/**
 * What the generators need: a buffered (non-streaming) chat call and a way
 * to ask whether the client is configured. `available()` lets generators
 * decide whether to short-circuit to the deterministic provider before they
 * burn a prompt-construction budget.
 */
export interface LlmChatClient {
  readonly name: string;
  available(): boolean;
  chat(req: LlmChatRequest): Promise<LlmChatResponse>;
}
