/**
 * Shared prompt-context conventions.
 *
 * Generators embed a machine-readable JSON block between <context> markers in
 * every prompt. LLM providers see it as grounding data; the deterministic
 * provider parses it to render specific, metric-referencing text offline.
 * The same object is persisted as `reasoningInputs` for AI transparency.
 */

export const CONTEXT_OPEN = "<context>";
export const CONTEXT_CLOSE = "</context>";

export function embedContext(context: Record<string, unknown>): string {
  return `${CONTEXT_OPEN}${JSON.stringify(context)}${CONTEXT_CLOSE}`;
}

export function extractContext(prompt: string): Record<string, unknown> | null {
  const start = prompt.indexOf(CONTEXT_OPEN);
  const end = prompt.lastIndexOf(CONTEXT_CLOSE);
  if (start === -1 || end === -1 || end <= start) return null;
  const raw = prompt.slice(start + CONTEXT_OPEN.length, end);
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Contribution snapshot embedded in prompt contexts. */
export interface ContextContribution {
  signalType: string;
  label: string;
  value: number;
  previousValue: number | null;
  unit: string;
  category?: string;
  weightedContribution: number;
}

export function formatMetric(value: number, unit: string): string {
  switch (unit) {
    case "percent":
      return `${value}%`;
    case "days":
      return `${value} days`;
    case "hours":
      return `${value} hours`;
    case "boolean":
      return value >= 1 ? "yes" : "no";
    default:
      return `${value}`;
  }
}
