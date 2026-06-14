/**
 * Signal catalog.
 *
 * The catalog is extensible: new signal types are registered at runtime via
 * `registerSignalType` (used by Signal Plugins) without modifying scoring logic.
 * Scoring consumes the catalog metadata, never hardcoded signal names.
 */

export type SignalCategory = "product" | "support" | "relationship" | "billing" | "custom";

/** Direction in which a HIGHER raw value moves churn risk. */
export type RiskDirection = "increases_risk" | "decreases_risk";

export interface SignalTypeDefinition {
  /** Stable machine identifier, e.g. "feature_adoption_pct" */
  key: string;
  /** Human label shown in UI and narratives, e.g. "Feature Adoption" */
  label: string;
  category: SignalCategory;
  unit: "percent" | "count" | "hours" | "days" | "score" | "ratio" | "boolean";
  direction: RiskDirection;
  /** Expected healthy range used for normalization. */
  healthyMin: number;
  healthyMax: number;
  description: string;
}

const catalog = new Map<string, SignalTypeDefinition>();

export function registerSignalType(def: SignalTypeDefinition): void {
  if (catalog.has(def.key)) {
    throw new Error(`Signal type already registered: ${def.key}`);
  }
  catalog.set(def.key, def);
}

export function getSignalType(key: string): SignalTypeDefinition | undefined {
  return catalog.get(key);
}

export function listSignalTypes(): SignalTypeDefinition[] {
  return [...catalog.values()];
}

/** Built-in MVP signals (spec section 7). */
export const BUILTIN_SIGNALS: SignalTypeDefinition[] = [
  // Product signals
  { key: "dau_wau_ratio", label: "DAU/WAU Ratio", category: "product", unit: "ratio", direction: "decreases_risk", healthyMin: 0, healthyMax: 1, description: "Engagement consistency: daily active over weekly active users." },
  { key: "feature_adoption_pct", label: "Feature Adoption", category: "product", unit: "percent", direction: "decreases_risk", healthyMin: 0, healthyMax: 100, description: "Share of purchased features actively used." },
  { key: "sessions_30d", label: "Sessions (30d)", category: "product", unit: "count", direction: "decreases_risk", healthyMin: 0, healthyMax: 200, description: "Total sessions in the trailing 30 days." },
  { key: "days_since_last_login", label: "Days Since Last Login", category: "product", unit: "days", direction: "increases_risk", healthyMin: 0, healthyMax: 30, description: "Recency of engagement." },
  // Support signals
  { key: "open_ticket_count", label: "Open Tickets", category: "support", unit: "count", direction: "increases_risk", healthyMin: 0, healthyMax: 20, description: "Unresolved support burden." },
  { key: "avg_resolution_hours", label: "Avg Resolution Time", category: "support", unit: "hours", direction: "increases_risk", healthyMin: 0, healthyMax: 72, description: "Average support ticket resolution time." },
  { key: "latest_csat", label: "Latest CSAT", category: "support", unit: "score", direction: "decreases_risk", healthyMin: 1, healthyMax: 5, description: "Most recent customer satisfaction score." },
  // Relationship signals
  { key: "champion_change", label: "Champion Change", category: "relationship", unit: "boolean", direction: "increases_risk", healthyMin: 0, healthyMax: 1, description: "Primary champion departed or changed in the last 90 days." },
  { key: "days_since_qbr", label: "Days Since QBR", category: "relationship", unit: "days", direction: "increases_risk", healthyMin: 0, healthyMax: 180, description: "Time since last quarterly business review." },
  { key: "nps", label: "NPS", category: "relationship", unit: "score", direction: "decreases_risk", healthyMin: -100, healthyMax: 100, description: "Latest net promoter score from this account." },
  { key: "renewal_days", label: "Days To Renewal", category: "relationship", unit: "days", direction: "decreases_risk", healthyMin: 0, healthyMax: 365, description: "Proximity of contract renewal — fewer remaining days means higher near-term commercial exposure." },
];

for (const s of BUILTIN_SIGNALS) registerSignalType(s);
