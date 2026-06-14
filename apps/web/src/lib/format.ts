// Pure formatting and risk-classification helpers.

import type { RiskCategory } from "../api/types";

/** Map a 0-100 risk score to its category. Green <40, amber 40-70, red >70. */
export function riskCategory(score: number): RiskCategory {
  if (score > 70) return "red";
  if (score >= 40) return "amber";
  return "green";
}

/** The only risk classification colors used anywhere in the product. */
export const RISK_COLORS: Record<RiskCategory, string> = {
  green: "#16a34a",
  amber: "#d97706",
  red: "#dc2626",
};

export function riskColor(category: RiskCategory): string {
  return RISK_COLORS[category];
}

/** Compact USD: $950, $12.5K, $1.2M, $3.4B. */
export function formatCurrency(value: number): string {
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${sign}$${trimZero((abs / 1_000_000_000).toFixed(1))}B`;
  if (abs >= 1_000_000) return `${sign}$${trimZero((abs / 1_000_000).toFixed(1))}M`;
  if (abs >= 1_000) return `${sign}$${trimZero((abs / 1_000).toFixed(1))}K`;
  return `${sign}$${Math.round(abs)}`;
}

function trimZero(s: string): string {
  return s.endsWith(".0") ? s.slice(0, -2) : s;
}

/** Full USD with thousands separators: $1,234,567. */
export function formatCurrencyFull(value: number): string {
  const sign = value < 0 ? "-" : "";
  return `${sign}$${Math.round(Math.abs(value)).toLocaleString("en-US")}`;
}

/** ISO-style date "2026-06-11" from any parsable date input. Returns em dash for empty input. */
export function formatDate(input: string | number | Date | null | undefined): string {
  if (input === null || input === undefined || input === "") return "—";
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return "—";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** "2026-06-11 14:05" style timestamp. */
export function formatDateTime(input: string | number | Date | null | undefined): string {
  if (input === null || input === undefined || input === "") return "—";
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return "—";
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${formatDate(d)} ${hh}:${mm}`;
}

/** Relative time: "just now", "5m ago", "2h ago", "3d ago"; falls back to date beyond 14 days. */
export function relativeTime(input: string | number | Date | null | undefined, now: Date = new Date()): string {
  if (input === null || input === undefined || input === "") return "—";
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return "—";
  const diffMs = now.getTime() - d.getTime();
  if (diffMs < 0) return formatDate(d);
  const sec = Math.floor(diffMs / 1000);
  if (sec < 60) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const days = Math.floor(hr / 24);
  if (days <= 14) return `${days}d ago`;
  return formatDate(d);
}

/** Format a score delta: "+12", "-5", "0". Null -> em dash. */
export function formatDelta(delta: number | null | undefined): string {
  if (delta === null || delta === undefined) return "—";
  const rounded = Math.round(delta);
  if (rounded > 0) return `+${rounded}`;
  return String(rounded);
}

/** Duration in ms -> "1.2s", "450ms", "2m 05s". */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${trimZero(sec.toFixed(1))}s`;
  const min = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${min}m ${String(rem).padStart(2, "0")}s`;
}

/** Confidence 0-1 or 0-100 -> "91%". */
export function formatConfidence(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  const pct = value <= 1 ? value * 100 : value;
  return `${Math.round(pct)}%`;
}

/**
 * Format a "days" quantity for compact UI display.
 *
 * Rules:
 *   - < 0.04 days (~1h) → "<1h"
 *   - < 1 day → "Nh" (rounded hours)
 *   - >= 1 day → "X.X days" (1 decimal, trimmed)
 *
 * Backend signals frequently arrive as messy floats (e.g. 9.16, 0.5). We
 * want the dashboard to read like a colleague would speak.
 */
export function formatDays(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  const abs = Math.abs(value);
  if (abs < 1 / 24) return "<1h";
  if (abs < 1) {
    const hours = Math.round(abs * 24);
    return `${hours}h`;
  }
  const sign = value < 0 ? "-" : "";
  const rounded = trimZero(abs.toFixed(1));
  return `${sign}${rounded} day${rounded === "1" ? "" : "s"}`;
}

/**
 * Format an integer-ish count with a unit label.
 *
 * 21.94 sessions → "22 sessions"; 1.04 ticket → "1 ticket". Always rounds
 * and selects singular vs. plural so values like "1.04 sessions" never leak
 * to the user.
 */
export function formatCount(
  value: number | null | undefined,
  singular: string,
  plural?: string,
): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  const n = Math.round(value);
  const noun = n === 1 ? singular : plural ?? `${singular}s`;
  return `${n} ${noun}`;
}

/**
 * Format a 0-1 (or 0-100) ratio as a percentage.
 *
 * - Values >= 1 are treated as already on a 0-100 scale.
 * - Values < 0.1 keep 1 decimal (so "4.2%" doesn't collapse to "4%").
 * - Otherwise rounded to the nearest integer.
 */
export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  const pct = value <= 1 ? value * 100 : value;
  if (pct > 0 && pct < 10) return `${trimZero(pct.toFixed(1))}%`;
  return `${Math.round(pct)}%`;
}

/**
 * Format a number of hours.
 *
 * 37.28 → "37h"; > 24 → "1d 13h".
 */
export function formatHours(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  if (value < 1) {
    if (value <= 0) return "0h";
    return "<1h";
  }
  if (value < 24) return `${Math.round(value)}h`;
  const days = Math.floor(value / 24);
  const remH = Math.round(value % 24);
  return remH === 0 ? `${days}d` : `${days}d ${remH}h`;
}

/** Best-effort humanized hint for the common 5-field cron expressions used by agents. */
export function humanizeCron(expr: string | null | undefined): string {
  if (!expr) return "Event-driven";
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return expr;
  const [min, hour, dom, , dow] = parts;
  const pad = (v: string) => v.padStart(2, "0");
  if (min.startsWith("*/") && hour === "*") return `Every ${min.slice(2)} minutes`;
  if (/^\d+$/.test(min) && hour.startsWith("*/")) return `Every ${hour.slice(2)} hours`;
  if (/^\d+$/.test(min) && /^\d+$/.test(hour)) {
    const time = `${pad(hour)}:${pad(min)}`;
    if (dom === "*" && dow === "*") return `Daily at ${time}`;
    if (dow !== "*" && dom === "*") {
      const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
      const dayName = /^\d$/.test(dow) ? names[Number(dow)] : dow;
      return `Weekly on ${dayName} at ${time}`;
    }
    if (dom !== "*" && dow === "*") return `Monthly on day ${dom} at ${time}`;
  }
  return expr;
}
