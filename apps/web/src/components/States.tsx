/**
 * Shared empty / loading / inline-state primitives.
 *
 * The redesigned states surface a clear title + secondary hint so users always
 * know whether to wait, take action, or refresh — no bare "No data available."
 * strings. Accepts children for ad-hoc CTAs (e.g. a "Connect Salesforce"
 * button inside an empty integrations list), plus a higher-level `cta` prop
 * for the common case of a single labeled button.
 */
import type { MouseEventHandler, ReactNode } from "react";

/**
 * Notion-style pulse: three dots that fade in/out. No harsh spin. Used in
 * every loading state across the app for a calmer, less-buzzy feel.
 */
function PulseDots({ ariaLabel }: { ariaLabel: string }) {
  return (
    <span className="pulse-dots" role="status" aria-label={ariaLabel}>
      <span className="pulse-dot" />
      <span className="pulse-dot" />
      <span className="pulse-dot" />
    </span>
  );
}

export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="state-block loading-state" role="status" aria-live="polite">
      <PulseDots ariaLabel={label} />
      <p className="state-loading-label">{label}</p>
    </div>
  );
}

export interface EmptyCta {
  label: string;
  onClick?: MouseEventHandler<HTMLButtonElement>;
  href?: string;
  variant?: "primary" | "ghost" | "default";
}

interface EmptyProps {
  label?: string;
  hint?: string;
  icon?: ReactNode;
  /** Optional primary CTA (button or link) — common case for empty surfaces. */
  cta?: EmptyCta;
  /** Arbitrary children, rendered below the CTA for power-user empties. */
  children?: ReactNode;
}

export function Empty({ label = "Nothing here yet.", hint, icon, cta, children }: EmptyProps) {
  return (
    <div className="state-block empty-state">
      {icon && <span className="state-icon" aria-hidden="true">{icon}</span>}
      <p className="state-title">{label}</p>
      {hint && <p className="state-hint">{hint}</p>}
      {cta && (
        <div className="state-cta">
          {cta.href ? (
            <a
              className={`btn ${cta.variant === "primary" ? "primary" : cta.variant === "ghost" ? "ghost" : ""}`}
              href={cta.href}
            >
              {cta.label}
            </a>
          ) : (
            <button
              type="button"
              className={`btn ${cta.variant === "primary" ? "primary" : cta.variant === "ghost" ? "ghost" : ""}`}
              onClick={cta.onClick}
            >
              {cta.label}
            </button>
          )}
        </div>
      )}
      {children && <div className="state-children">{children}</div>}
    </div>
  );
}

/** Compact inline pending indicator for in-context loading (e.g. while a button is firing). */
export function InlinePending({ label = "Working…" }: { label?: string }) {
  return (
    <span
      className="muted inline-pending"
      role="status"
      aria-live="polite"
      style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 12 }}
    >
      <PulseDots ariaLabel={label} />
      {label}
    </span>
  );
}
