const TONE: Record<string, "ok" | "warn" | "bad" | ""> = {
  // outreach
  draft: "",
  edited: "warn",
  approved: "ok",
  rejected: "bad",
  sent: "ok",
  // agent runs
  running: "warn",
  succeeded: "ok",
  failed: "bad",
  rolled_back: "bad",
  // sync
  never: "",
  success: "ok",
  // tasks
  open: "",
  in_progress: "warn",
  done: "ok",
  canceled: "",
  // priorities
  low: "",
  medium: "",
  high: "warn",
  critical: "bad",
  // drift severities
  none: "",
  moderate: "warn",
  // audit decisions / outcomes
  ok: "ok",
  error: "bad",
};

/** Uppercase status tag with a consistent tone mapping across the product. */
export function StatusChip({ value }: { value: string | null | undefined }) {
  if (!value) return <span className="faint">—</span>;
  const tone = TONE[value] ?? "";
  return <span className={`chip${tone ? ` ${tone}` : ""}`}>{value.replace(/_/g, " ")}</span>;
}
