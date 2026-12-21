/**
 * ExecutionResultCard — renders the inline result of an SSE `execution_result`
 * event under the assistant's message. The backend now executes "safe" actions
 * automatically (e.g. drafting a Gmail message, booking a calendar event) and
 * surfaces the result + deep links via this event.
 *
 * Per the Verakis operating manual:
 *   - AI actions remain assistive: this card never says "Sent" — it surfaces
 *     drafts and previews the user must open and review.
 *   - Audit-first: the underlying audit log already records the execution; the
 *     card is purely a visual confirmation.
 *
 * Per-tool CTAs:
 *   generate_outreach → "Open Gmail draft" + "View in Verakis"
 *   schedule_call    → "View calendar event" + "Join Meet" + "View account"
 *   create_task      → "View task"
 *
 * Unknown toolName falls back to a generic "Executed" badge with whichever
 * links the backend supplied (link key → label is humanised).
 */
import type { ReactNode } from "react";

export interface ExecutionResultCardProps {
  toolName: string;
  result: Record<string, unknown>;
  links: Record<string, string>;
  /** Optional sub-line, defaults to "{result.provider === "teams_deeplink" ? "Open Teams to finish booking. No invitation has been sent." : "Completed automatically."}". */
  autoApproved?: boolean;
}

interface CtaSpec {
  key: string;
  label: string;
  external: boolean;
  variant?: "primary" | "ghost";
}

/**
 * Map a tool name + a links bag to a deterministic, ordered list of CTAs.
 * The card always renders only the CTAs whose underlying links exist, so it
 * degrades gracefully when the backend omits one (e.g. no Meet link).
 */
function ctasFor(toolName: string): CtaSpec[] {
  switch (toolName) {
    case "generate_outreach":
    case "outreach.send_email":
      return [
        { key: "gmail_draft", label: "Open Gmail draft", external: true, variant: "primary" },
        { key: "account", label: "View in Verakis", external: false, variant: "ghost" },
      ];
    case "schedule_call":
    case "schedule.book_call":
      return [
        { key: "event", label: "View calendar event", external: true, variant: "primary" },
        { key: "meet", label: "Join Meet", external: true, variant: "ghost" },
        { key: "account", label: "View account", external: false, variant: "ghost" },
      ];
    case "create_task":
    case "task.create":
      return [{ key: "task", label: "View task", external: false, variant: "primary" }];
    default:
      return [];
  }
}

/** Best-effort humaniser for unknown link keys ("foo_bar" → "Open Foo bar"). */
function humaniseLinkKey(key: string): string {
  const cleaned = key.replace(/_/g, " ").replace(/-/g, " ").trim();
  if (cleaned.length === 0) return "Open link";
  return `Open ${cleaned.charAt(0).toUpperCase()}${cleaned.slice(1)}`;
}

function prettyToolName(name: string): string {
  const cleaned = name.replace(/\./g, " ").replace(/_/g, " ");
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

/** Pull a string field from the result bag under any of the candidate keys. */
function pickString(
  result: Record<string, unknown>,
  keys: string[],
): string | null {
  for (const k of keys) {
    const v = result[k];
    if (typeof v === "string" && v.trim().length > 0) return v;
  }
  // Allow one level of nesting under a `draft` / `outreach` object.
  for (const container of ["draft", "outreach", "email"]) {
    const obj = result[container];
    if (obj && typeof obj === "object") {
      for (const k of keys) {
        const v = (obj as Record<string, unknown>)[k];
        if (typeof v === "string" && v.trim().length > 0) return v;
      }
    }
  }
  return null;
}

/**
 * Inline preview of a drafted outreach email when the execution result carries
 * a subject + body. Read-only confirmation — never says "Sent"; the user opens
 * and reviews the draft via the CTA. Truncates long bodies so the card stays
 * scannable.
 */
function DraftPreview({ subject, body }: { subject: string; body: string }) {
  const MAX = 600;
  const truncated = body.length > MAX;
  const shown = truncated ? body.slice(0, MAX).trimEnd() + "…" : body;
  return (
    <div className="execution-draft-preview">
      <div className="execution-draft-subject">
        <span className="execution-draft-subject-label">Subject</span>
        <span className="execution-draft-subject-text">{subject}</span>
      </div>
      <div className="execution-draft-body">{shown}</div>
    </div>
  );
}

function CtaButton({ href, external, variant, children }: {
  href: string;
  external: boolean;
  variant?: "primary" | "ghost";
  children: ReactNode;
}) {
  const cls = `btn sm${variant === "primary" ? " primary" : variant === "ghost" ? " ghost" : ""}`;
  if (external) {
    return (
      <a className={cls} href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  }
  return (
    <a className={cls} href={href}>
      {children}
    </a>
  );
}

export function ExecutionResultCard({
  toolName,
  result,
  links,
  autoApproved = true,
}: ExecutionResultCardProps) {
  // Surface a draft preview when the result carries a subject + body (outreach).
  const subject = pickString(result, ["subject", "title"]);
  const body = pickString(result, ["body", "message", "content"]);
  const showDraft = Boolean(subject && body);
  const outcome = result.provider === "teams_deeplink" ? "Link prepared" :
    toolName === "generate_outreach" ? "Draft saved" :
    toolName === "schedule_call" && result.provider === "google" ? "Booked" : "Executed";
  const specs: CtaSpec[] = result.provider === "teams_deeplink"
    ? [{ key: "event", label: "Open Teams link", external: true, variant: "primary" },
       { key: "account", label: "View account", external: false }]
    : ctasFor(toolName);
  const usedKeys = new Set<string>(result.provider === "teams_deeplink" ? ["meet"] : []);
  const ctas: ReactNode[] = [];
  for (const spec of specs) {
    const href = links[spec.key];
    if (!href) continue;
    usedKeys.add(spec.key);
    ctas.push(
      <CtaButton
        key={spec.key}
        href={href}
        external={spec.external}
        variant={spec.variant}
      >
        {spec.label}
      </CtaButton>,
    );
  }
  // Render any extra links the backend supplied that don't match a known
  // CTA — better to show them than swallow them.
  for (const [key, href] of Object.entries(links)) {
    if (usedKeys.has(key) || !href) continue;
    ctas.push(
      <CtaButton key={key} href={href} external variant="ghost">
        {humaniseLinkKey(key)}
      </CtaButton>,
    );
  }

  return (
    <div className="execution-card" role="group" aria-label="Execution result">
      <div className="execution-card-head">
        <span className="execution-card-tool">{prettyToolName(toolName)}</span>
        <span className="execution-card-badge" aria-label={outcome}>
          <svg
            width="10"
            height="10"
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
          {outcome}
        </span>
      </div>
      {showDraft && subject && body && <DraftPreview subject={subject} body={body} />}
      {ctas.length > 0 && <div className="execution-card-ctas">{ctas}</div>}
      {autoApproved && (
        <p className="execution-card-note">Auto-approved (user-instructed safe action)</p>
      )}
    </div>
  );
}
