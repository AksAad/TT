/**
 * ExecutionPipeline — the live, prominent "what the orchestrator is doing right
 * now" stepper (Claude Code / Devin / Manus family).
 *
 * Renders an ordered list of pipeline phases as they arrive:
 *   Reviewing account health → Prioritizing revenue exposure →
 *   Contacting Calendar Agent → Creating Meet links → Drafting outreach →
 *   Completed.
 *
 * Each step shows:
 *   - a status glyph: spinner (active), check (done), hollow dot (pending);
 *   - the phase label;
 *   - an agent/tool sub-label (e.g. "Calendar Agent", "create_meet_link").
 *
 * While streaming it sits at the top of the assistant turn, fully expanded.
 * Once the run completes it collapses into a compact
 * "✓ 5 steps · 4.2s" chip that the user can click to re-expand.
 *
 * This component is purely presentational over `PipelineStep[]` produced by
 * `buildSteps` in lib/verakionPipeline — it holds no SSE logic itself.
 */
import { useEffect, useState } from "react";
import type { PipelineStep } from "../lib/verakionPipeline";
import { formatDuration } from "../lib/format";

function Spinner() {
  return <span className="pipeline-spinner" aria-hidden="true" />;
}

function CheckGlyph() {
  return (
    <svg
      className="pipeline-check"
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

function PendingGlyph() {
  return <span className="pipeline-pending-dot" aria-hidden="true" />;
}

export interface ExecutionPipelineProps {
  steps: PipelineStep[];
  /** Whether the run has finished (collapses to chip + shows duration). */
  finished: boolean;
  /** Total run duration in ms, when known (from the `done` event). */
  durationMs?: number | null;
}

export function ExecutionPipeline({ steps, finished, durationMs }: ExecutionPipelineProps) {
  // While streaming we stay open. On completion we auto-collapse to the chip,
  // but keep it user-toggleable.
  const [open, setOpen] = useState(true);
  useEffect(() => {
    if (finished) setOpen(false);
    else setOpen(true);
  }, [finished]);

  if (steps.length === 0) return null;

  const completedCount = steps.filter((s) => s.phase !== "completed").length;
  const durationLabel =
    typeof durationMs === "number" && durationMs > 0 ? formatDuration(durationMs) : null;

  if (finished && !open) {
    return (
      <button
        type="button"
        className="pipeline-chip"
        onClick={() => setOpen(true)}
        aria-expanded="false"
        aria-label={`Execution pipeline: ${completedCount} steps complete. Expand for detail.`}
      >
        <span className="pipeline-chip-check" aria-hidden="true">
          <CheckGlyph />
        </span>
        <span className="pipeline-chip-text">
          {completedCount} step{completedCount === 1 ? "" : "s"}
          {durationLabel ? ` · ${durationLabel}` : ""}
        </span>
        <span className="pipeline-chip-caret" aria-hidden="true">
          ›
        </span>
      </button>
    );
  }

  return (
    <div className="execution-pipeline" data-finished={finished ? "true" : "false"}>
      <div className="execution-pipeline-head">
        <span className="execution-pipeline-title">
          {finished ? "Execution pipeline" : "Verakion is working"}
        </span>
        <div className="execution-pipeline-head-right">
          {durationLabel && finished && (
            <span className="execution-pipeline-duration num">{durationLabel}</span>
          )}
          {finished && (
            <button
              type="button"
              className="execution-pipeline-collapse"
              onClick={() => setOpen(false)}
              aria-label="Collapse pipeline"
            >
              Collapse
            </button>
          )}
        </div>
      </div>
      <ol className="execution-pipeline-steps">
        {steps.map((step, i) => (
          <li
            key={step.phase}
            className={`pipeline-step pipeline-step-${step.status}`}
            data-last={i === steps.length - 1 ? "true" : "false"}
          >
            <span className="pipeline-step-rail" aria-hidden="true">
              <span className="pipeline-step-glyph">
                {step.status === "active" ? (
                  <Spinner />
                ) : step.status === "done" ? (
                  <CheckGlyph />
                ) : (
                  <PendingGlyph />
                )}
              </span>
            </span>
            <span className="pipeline-step-body">
              <span className="pipeline-step-label">{step.label}</span>
              {step.subLabel && step.phase !== "completed" && (
                <span className="pipeline-step-sub">{step.subLabel}</span>
              )}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
