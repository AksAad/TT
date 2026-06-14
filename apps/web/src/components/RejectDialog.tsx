/**
 * RejectDialog — inline reject-with-reason modal.
 *
 * Replaces `window.prompt()` for plan / proposal rejection. The reason is
 * required so the audit trail captures *why* the human said no; this is a
 * first-class part of the Human-in-the-Loop contract (CLAUDE.md).
 *
 * Renders into the document body via a `.modal-backdrop > .modal` overlay
 * (tokens already defined in `styles.css`). Five preset reasons surface as
 * chip buttons; clicking one fills the textarea so the user can refine it.
 *
 * Props are intentionally minimal — callers stay in control of mount/unmount
 * and the busy state. The dialog itself only owns its draft reason text.
 */
import { useEffect, useRef, useState } from "react";

interface Props {
  open: boolean;
  onSubmit: (reason: string) => void;
  onCancel: () => void;
  /** Optional human-readable label for the plan/proposal being rejected. */
  planLabel?: string;
  /** When true, disables the buttons (e.g. while the parent's mutation runs). */
  busy?: boolean;
}

const PRESETS: string[] = [
  "Low confidence",
  "Wrong account",
  "Bad timing",
  "I'll do this manually",
  "Not relevant",
];

export function RejectDialog({ open, onSubmit, onCancel, planLabel, busy }: Props) {
  const [reason, setReason] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Reset draft text every time the dialog (re-)opens.
  useEffect(() => {
    if (open) {
      setReason("");
      // Give the textarea focus once the modal is in the DOM.
      requestAnimationFrame(() => textareaRef.current?.focus());
    }
  }, [open]);

  // Close on Escape.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const trimmed = reason.trim();
  const canSubmit = trimmed.length > 0 && !busy;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reject-dialog-title"
      onClick={() => {
        if (!busy) onCancel();
      }}
    >
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3 id="reject-dialog-title">
          Reject {planLabel ? <span className="muted">— {planLabel}</span> : "plan"}
        </h3>

        <p className="muted" style={{ margin: "0 0 10px", fontSize: 13 }}>
          A reason is required. It will be recorded in the audit trail so the
          team can see why this plan didn't ship.
        </p>

        <div
          className="row"
          style={{ flexWrap: "wrap", gap: 6, margin: "0 0 12px" }}
          role="group"
          aria-label="Common reasons"
        >
          {PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className="chip"
              style={{ cursor: "pointer" }}
              disabled={busy}
              onClick={() => {
                setReason(preset);
                textareaRef.current?.focus();
              }}
            >
              {preset}
            </button>
          ))}
        </div>

        <div className="field">
          <label htmlFor="reject-dialog-reason">Reason</label>
          <textarea
            id="reject-dialog-reason"
            ref={textareaRef}
            className="textarea"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Pick a preset above or write your own…"
            disabled={busy}
          />
        </div>

        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 4 }}>
          <button type="button" className="btn sm" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="btn sm danger"
            disabled={!canSubmit}
            onClick={() => onSubmit(trimmed)}
          >
            {busy ? "Rejecting…" : "Reject"}
          </button>
        </div>
      </div>
    </div>
  );
}
