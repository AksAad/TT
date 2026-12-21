import { randomUUID } from "node:crypto";
import type { ChatResponse, LlmProvider } from "./provider";

function answer(content: string): ChatResponse {
  return { message: { role: "assistant", content }, finish_reason: "stop" };
}

function call(name: string, args: Record<string, string>): ChatResponse {
  return {
    finish_reason: "tool_calls",
    message: { role: "assistant", content: null, tool_calls: [{
      id: randomUUID(), type: "function", function: { name, arguments: JSON.stringify(args) },
    }] },
  };
}

/** No model calls or simulated results. The existing agent loop owns every tool execution. */
export const localProvider: LlmProvider = {
  name: "local-rules",
  models: ["local-rules"],
  available: () => true,
  supportsTooling: () => true,
  async healthCheck() { return { healthy: true }; },
  async chat({ messages }) {
    const last = messages[messages.length - 1];
    const text = last?.content?.trim() ?? "";
    if (last?.role === "tool") return answer(text);
    if (/^(?:what do you remember|show (?:my )?memory)[?.]?$/i.test(text))
      return answer(messages[0].content || "You have no saved memories.");
    const booking = /^schedule a call with (.{1,150}) at (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:Z|[+-]\d\d:\d\d))$/i.exec(text);
    if (booking) return call("schedule_call", { accountName: booking[1], startTime: booking[2] });
    const account = /^(?:summari[sz]e|brief me on|why is) (.+?)(?: at risk)?[?.]?$/i.exec(text);
    if (account) return call("summarize_account", { accountName: account[1] });
    if (/\b(risk|churn|expos(?:ed|ure)|revenue|mrr)\b/i.test(text)) return call("list_at_risk_accounts", {});
    return answer("Ask “What do you remember?” to recall saved facts and preferences. Local mode supports portfolio risk, revenue exposure and account summaries. " +
      "To schedule a 30-minute call, type “Schedule a call with [account] at [ISO time with seconds and zone]”. " +
      "Google Calendar books automatically when connected. Otherwise you get a Teams link.");
  },
  async *chatStream(req) {
    const response = await this.chat(req);
    if (response.message.content) yield { contentDelta: response.message.content };
    for (const [index, tool] of (response.message.tool_calls ?? []).entries()) {
      yield { toolCallDelta: { index, id: tool.id, nameDelta: tool.function.name, argumentsDelta: tool.function.arguments } };
    }
    yield { finishReason: response.finish_reason };
  },
};
