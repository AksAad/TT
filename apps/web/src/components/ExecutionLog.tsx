/**
 * ExecutionLog — the detailed, expandable execution trace (Claude Code's
 * tool-call disclosure family).
 *
 * For each step it shows: the event/tool name in monospace, a compact argument
 * preview, a result preview, the agent that ran it, and timing — all indented
 * under a collapsible disclosure.
 *
 * Two sources of truth:
 *   - LIVE: pass `entries` (derived from the SSE buffer during streaming).
 *   - PAST: pass a `messageId`; the component lazily fetches
 *     GET /api/v1/verakion/messages/:messageId/trace when first expanded and
 *     renders the persisted trace. A 404 / missing endpoint degrades to a
 *     quiet "trace unavailable" line rather than crashing.
 *
 * Either source is reduced to the same `PipelineEntry[]` shape so rendering is
 * shared.
 */
import { useCallback, useEffect, useState } from "react";
import { verakionApi } from "../api/verakion";
import {
  entryFromTraceStep,
  prettyAgent,
  type PipelineEntry,
} from "../lib/verakionPipeline";
import { formatDuration } from "../lib/format";

/** Compactly stringify an arguments / result bag for an inline preview. */
function previewValue(value: unknown, max = 140): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.length > max ? value.slice(0, max) + "…" : value;
  try {
    const json = JSON.stringify(value);
    if (!json || json === "{}" || json === "[]") return "";
    return json.length > max ? json.slice(0, max) + "…" : json;
  } catch {
    return String(value);
  }
}

function LogRow({ entry }: { entry: PipelineEntry }) {
  const argPreview =
    entry.arguments && Object.keys(entry.arguments).length > 0
      ? previewValue(entry.arguments)
      : "";
  const resultPreview = previewValue(entry.result);
  const isTool = entry.type === "tool_invoke" || entry.type === "tool_result" || entry.type === "execution_result";
  const name = entry.toolName ?? entry.type.replace(/_/g, " ");
  return (
    <div className={`exec-log-row exec-log-row-${entry.type}`}>
      <div className="exec-log-row-head">
        <span className={`exec-log-name${isTool ? " is-tool" : ""}`}>{name}</span>
        {entry.subagent && (
          <span className="exec-log-agent">{prettyAgent(entry.subagent)}</span>
        )}
        {typeof entry.durationMs === "number" && entry.durationMs > 0 && (
          <span className="exec-log-timing num">{formatDuration(entry.durationMs)}</span>
        )}
      </div>
      {entry.detail && <div className="exec-log-detail">{entry.detail}</div>}
      {argPreview && (
        <div className="exec-log-kv">
          <span className="exec-log-kv-key">args</span>
          <code className="exec-log-kv-val">{argPreview}</code>
        </div>
      )}
      {resultPreview && (
        <div className="exec-log-kv">
          <span className="exec-log-kv-key">result</span>
          <code className="exec-log-kv-val">{resultPreview}</code>
        </div>
      )}
    </div>
  );
}

export interface ExecutionLogProps {
  /** Live entries from the SSE buffer (omit for past-message mode). */
  entries?: PipelineEntry[];
  /** Past-message mode: fetch the persisted trace on first expand. */
  messageId?: string;
  /** Render starting expanded (default false). */
  defaultOpen?: boolean;
}

export function ExecutionLog({ entries, messageId, defaultOpen = false }: ExecutionLogProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [fetched, setFetched] = useState<PipelineEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  const isPast = messageId !== undefined && entries === undefined;

  const loadTrace = useCallback(async () => {
    if (!messageId) return;
    setLoading(true);
    setUnavailable(false);
    try {
      const trace = await verakionApi.messageTrace(messageId);
      const mapped = (trace.steps ?? [])
        .map((s, i) => entryFromTraceStep(s, i))
        .filter((e): e is PipelineEntry => e !== null);
      setFetched(mapped);
      if (mapped.length === 0) setUnavailable(true);
    } catch {
      // 404 / endpoint absent / network — degrade quietly.
      setUnavailable(true);
    } finally {
      setLoading(false);
    }
  }, [messageId]);

  // Lazily fetch the past trace the first time the user opens the disclosure.
  useEffect(() => {
    if (isPast && open && fetched === null && !loading && !unavailable) {
      void loadTrace();
    }
  }, [isPast, open, fetched, loading, unavailable, loadTrace]);

  const rows = isPast ? fetched ?? [] : entries ?? [];

  // In live mode with no entries yet, render nothing (the pipeline carries the
  // "working" affordance). In past mode we always render the toggle so the user
  // can attempt to re-open the trace.
  if (!isPast && rows.length === 0) return null;

  const count = rows.length;

  return (
    <div className="exec-log" data-open={open ? "true" : "false"}>
      <button
        type="button"
        className="exec-log-summary"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <span className="exec-log-caret" aria-hidden="true">
          ›
        </span>
        <span className="exec-log-summary-text">
          {isPast
            ? open
              ? "Execution log"
              : "Show execution log"
            : `Execution log${count > 0 ? ` · ${count} step${count === 1 ? "" : "s"}` : ""}`}
        </span>
      </button>
      {open && (
        <div className="exec-log-body">
          {loading && <div className="exec-log-empty">Loading trace…</div>}
          {!loading && unavailable && (
            <div className="exec-log-empty">Detailed trace unavailable for this message.</div>
          )}
          {!loading && !unavailable && rows.length === 0 && (
            <div className="exec-log-empty">No steps recorded.</div>
          )}
          {rows.map((entry) => (
            <LogRow key={entry.id} entry={entry} />
          ))}
        </div>
      )}
    </div>
  );
}
