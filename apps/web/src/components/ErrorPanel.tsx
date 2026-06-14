import { ApiError } from "../api/client";

interface ErrorPanelProps {
  error: unknown;
  onRetry?: () => void;
}

/** Structured error display: what happened, why, how to recover, retry option.
    Errors are never swallowed — every failed request renders through this. */
export function ErrorPanel({ error, onRetry }: ErrorPanelProps) {
  if (error == null) return null;
  const apiError = error instanceof ApiError ? error : null;
  const message = apiError?.message ?? (error instanceof Error ? error.message : String(error));
  const recovery = apiError?.recovery;
  const retryable = apiError ? apiError.retryable : true;

  return (
    <div className="error-panel" role="alert">
      <p className="error-title">{message}</p>
      {recovery && <p className="error-recovery">{recovery}</p>}
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        {retryable && onRetry && (
          <button type="button" className="btn sm" onClick={onRetry}>
            Retry
          </button>
        )}
        <span className="error-meta">
          {apiError?.code ?? "ERROR"}
          {apiError?.requestId ? ` · request ${apiError.requestId}` : ""}
        </span>
      </div>
    </div>
  );
}
