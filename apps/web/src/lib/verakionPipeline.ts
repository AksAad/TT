/**
 * Pipeline derivation for the Verakion live execution UI.
 *
 * The SSE stream emits a flat sequence of low-level events
 * (delegate / subagent_* / tool_* / execution_result / done). The executive
 * pipeline UI (Claude Code / Devin / Manus style) needs to roll these up into
 * an *ordered list of human-readable phases* with status (pending / active /
 * done) plus a per-step sub-label (which agent or tool is in flight).
 *
 * Two inputs drive a phase:
 *   1. An explicit `phase` key on the event (backend adds this cycle). When
 *      present it is authoritative — events sharing a phase collapse into one
 *      step, and the `label` field (if any) names it.
 *   2. A heuristic fallback derived from the event type / subagent / tool name
 *      so the pipeline still works against a backend that hasn't shipped the
 *      `phase`/`label` fields yet.
 *
 * This module is pure (no React) so it can be unit-tested and shared by both
 * ExecutionPipeline (the stepper) and ExecutionLog (the detailed disclosure).
 */
import type { StreamEvent, TraceStep } from "../api/verakion";

/** A normalised, render-agnostic record of one streamed event. */
export interface PipelineEntry {
  id: string;
  type: string;
  /** Resolved phase key (explicit or heuristic). */
  phase: string;
  /** Resolved human label for the phase. */
  phaseLabel: string;
  subagent?: string;
  toolName?: string;
  /** Compact summary line for the detailed log. */
  detail?: string;
  arguments?: Record<string, unknown>;
  result?: unknown;
  links?: Record<string, string>;
  durationMs?: number;
  at?: number;
}

export type StepStatus = "pending" | "active" | "done";

export interface PipelineStep {
  phase: string;
  label: string;
  status: StepStatus;
  /** Latest agent/tool sub-label for this step. */
  subLabel?: string;
  /** Entries that belong to this step (for the detailed log). */
  entries: PipelineEntry[];
}

/** Title-case an agent identifier: "calendar_agent" → "Calendar Agent". */
export function prettyAgent(name: string | undefined): string {
  if (!name) return "Agent";
  return (
    name
      .replace(/_agent$/, "")
      .split("_")
      .map((p) => (p.length === 0 ? p : p[0].toUpperCase() + p.slice(1)))
      .join(" ") + " Agent"
  );
}

/** Humanise a tool name: "create_meet_link" / "schedule.book_call" → readable. */
export function prettyTool(name: string | undefined): string {
  if (!name) return "tool";
  return name.replace(/\./g, " · ").replace(/_/g, " ");
}

/**
 * Heuristically map an event to a (phase, label) pair when the backend does not
 * supply explicit ones. Tuned to the canonical executive flow:
 *   Reviewing account health → Prioritizing revenue exposure →
 *   Contacting Calendar Agent → Creating Meet links → Drafting outreach →
 *   Completed.
 */
function heuristicPhase(e: {
  type: string;
  subagent?: string;
  toolName?: string;
}): { phase: string; label: string } {
  const sub = (e.subagent ?? "").toLowerCase();
  const tool = (e.toolName ?? "").toLowerCase();

  if (e.type === "done") return { phase: "completed", label: "Completed" };
  if (e.type === "thinking") {
    return { phase: "reviewing_health", label: "Reviewing account health" };
  }

  // Tool-driven phases take precedence — they name the concrete action.
  if (tool) {
    if (/meet|conference|video/.test(tool)) {
      return { phase: "creating_meet", label: "Creating Meet links" };
    }
    if (/schedule|calendar|book_call|book\b/.test(tool)) {
      return { phase: "contacting_calendar", label: "Contacting Calendar Agent" };
    }
    if (/outreach|email|draft|message/.test(tool)) {
      return { phase: "drafting_outreach", label: "Drafting outreach" };
    }
    if (/task|escalat/.test(tool)) {
      return { phase: "creating_tasks", label: "Creating follow-up tasks" };
    }
    if (/risk|score|health|account|briefing/.test(tool)) {
      return { phase: "reviewing_health", label: "Reviewing account health" };
    }
    if (/mrr|revenue|renewal|exposure/.test(tool)) {
      return { phase: "prioritizing_revenue", label: "Prioritizing revenue exposure" };
    }
  }

  // Agent-driven phases.
  if (sub) {
    if (/calendar|schedul/.test(sub)) {
      return { phase: "contacting_calendar", label: "Contacting Calendar Agent" };
    }
    if (/outreach|save|email/.test(sub)) {
      return { phase: "drafting_outreach", label: "Drafting outreach" };
    }
    if (/segment|revenue|mrr/.test(sub)) {
      return { phase: "prioritizing_revenue", label: "Prioritizing revenue exposure" };
    }
    if (/qbr|brief|drift|anomaly|morning/.test(sub)) {
      return { phase: "reviewing_health", label: "Reviewing account health" };
    }
    return { phase: `agent_${sub}`, label: `Contacting ${prettyAgent(e.subagent)}` };
  }

  return { phase: "working", label: "Working" };
}

/** Build a compact one-line detail string for the log view. */
function buildDetail(e: {
  type: string;
  subagent?: string;
  toolName?: string;
  task?: string;
  result?: unknown;
}): string {
  const agentPrefix = e.subagent ? `${prettyAgent(e.subagent)} · ` : "";
  switch (e.type) {
    case "thinking":
      return "Reasoning…";
    case "delegating":
      return `Delegating to ${prettyAgent(e.subagent)}${e.task ? `: ${e.task}` : ""}`;
    case "subagent_start":
      return `${prettyAgent(e.subagent)} started${e.task ? `: ${e.task}` : ""}`;
    case "subagent_thinking":
      return `${prettyAgent(e.subagent)} is reasoning…`;
    case "subagent_done":
      return `${prettyAgent(e.subagent)} completed`;
    case "tool_invoke":
      return `${agentPrefix}invoking ${prettyTool(e.toolName)}`;
    case "tool_result":
      return `${agentPrefix}${prettyTool(e.toolName)} returned`;
    case "execution_result":
      return `${agentPrefix}${prettyTool(e.toolName)} executed`;
    case "done":
      return "Run complete";
    default:
      return e.type.replace(/_/g, " ");
  }
}

/** Events that do not represent a discrete pipeline action (skip in stepper/log). */
const SKIP_TYPES = new Set(["thread", "content", "error", "subagent_content"]);

/**
 * Convert a raw SSE event into a PipelineEntry, or `null` for events that
 * should not appear in the pipeline/log (thread id, content tokens, errors).
 */
export function entryFromStreamEvent(
  e: StreamEvent,
  index: number,
): PipelineEntry | null {
  if (SKIP_TYPES.has(e.type)) return null;
  const ev = e as StreamEvent & {
    subagent?: string;
    toolName?: string;
    task?: string;
    arguments?: Record<string, unknown>;
    result?: unknown;
    links?: Record<string, string>;
    label?: string;
    phase?: string;
    durationMs?: number;
  };
  const heur = heuristicPhase(ev);
  const phase = ev.phase ?? heur.phase;
  const phaseLabel = ev.label ?? heur.label;
  return {
    id: `${e.type}-${index}`,
    type: e.type,
    phase,
    phaseLabel,
    subagent: ev.subagent,
    toolName: ev.toolName,
    detail: buildDetail(ev),
    arguments: ev.arguments,
    result: ev.result,
    links: ev.links,
    durationMs: ev.durationMs,
    at: Date.now(),
  };
}

/** Convert a persisted TraceStep into a PipelineEntry. */
export function entryFromTraceStep(s: TraceStep, index: number): PipelineEntry | null {
  if (s.type === "final" || SKIP_TYPES.has(s.type)) return null;
  const heur = heuristicPhase(s);
  return {
    id: `trace-${s.type}-${index}`,
    type: s.type,
    phase: s.phase ?? heur.phase,
    phaseLabel: s.label ?? heur.label,
    subagent: s.subagent,
    toolName: s.toolName,
    detail: buildDetail(s),
    arguments: s.arguments,
    result: s.result,
    links: s.links,
    durationMs: s.durationMs,
    at: s.at ? new Date(s.at).getTime() : undefined,
  };
}

/**
 * Roll up an ordered list of entries into ordered pipeline steps.
 *
 * @param entries   normalised entries in arrival order
 * @param finished  whether the run has completed (no `done` event implies the
 *                  last step is still active)
 */
export function buildSteps(entries: PipelineEntry[], finished: boolean): PipelineStep[] {
  const order: string[] = [];
  const map = new Map<string, PipelineStep>();

  for (const entry of entries) {
    if (entry.phase === "completed") continue; // terminal marker, not a step
    let step = map.get(entry.phase);
    if (!step) {
      step = {
        phase: entry.phase,
        label: entry.phaseLabel,
        status: "done",
        entries: [],
      };
      map.set(entry.phase, step);
      order.push(entry.phase);
    }
    // Prefer an explicit label if a later event in the same phase supplies one.
    if (entry.phaseLabel) step.label = entry.phaseLabel;
    step.entries.push(entry);
    if (entry.subagent) step.subLabel = prettyAgent(entry.subagent);
    else if (entry.toolName) step.subLabel = prettyTool(entry.toolName);
  }

  const steps = order.map((p) => map.get(p)!);
  if (steps.length === 0) return steps;

  if (finished) {
    for (const s of steps) s.status = "done";
    // Append a synthetic Completed step so the stepper terminates cleanly.
    steps.push({ phase: "completed", label: "Completed", status: "done", entries: [] });
  } else {
    // All but the last are done; the last is the active/in-flight step.
    for (let i = 0; i < steps.length; i++) {
      steps[i].status = i === steps.length - 1 ? "active" : "done";
    }
  }
  return steps;
}

/** Total elapsed time across entries, best-effort (ms). */
export function elapsedMs(entries: PipelineEntry[], doneDurationMs?: number): number | null {
  if (typeof doneDurationMs === "number" && doneDurationMs > 0) return doneDurationMs;
  const times = entries.map((e) => e.at).filter((t): t is number => typeof t === "number");
  if (times.length < 2) return null;
  return Math.max(...times) - Math.min(...times);
}
