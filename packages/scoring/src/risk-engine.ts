/**
 * Explainable weighted risk engine.
 *
 * All scoring math is driven by the signal catalog metadata (@verakis/core
 * signals.ts) — signal keys are never hardcoded here, so signal plugins can
 * extend the catalog without modifying this engine.
 */

import {
  Account,
  ChurnDefinition,
  Errors,
  RiskCategory,
  Signal,
  SignalCategory,
  SignalContribution,
  SignalTypeDefinition,
  classifyRisk,
  getSignalType,
  listSignalTypes,
} from "@verakis/core";

export interface RiskScoreComputation {
  score: number;
  category: RiskCategory;
  primaryRiskFactor: string;
  contributions: SignalContribution[];
  confidence: number;
  confidenceBand: "low" | "medium" | "high";
  churnDefinitionId: string;
  modelVersion: string;
}

export interface RiskEngineInput {
  account: Account;
  signals: Signal[];
  previousValues?: Record<string, number>;
}

/** Category weights (product 0.40, support 0.30, relationship 0.30). */
const CATEGORY_WEIGHTS: Record<"product" | "support" | "relationship", number> = {
  product: 0.4,
  support: 0.3,
  relationship: 0.3,
};

/** Billing and custom signals share the relationship weight bucket. */
function effectiveCategory(category: SignalCategory): "product" | "support" | "relationship" {
  if (category === "product" || category === "support") return category;
  return "relationship";
}

/** Signals observed within this many days count fully toward confidence. */
const RECENCY_FULL_DAYS = 14;
/** Beyond the full-credit window, recency credit decays linearly to zero here. */
const RECENCY_ZERO_DAYS = 90;

export class RiskEngine {
  private readonly churnDefinition: ChurnDefinition;
  private readonly modelVersion: string;
  private readonly now: () => Date;

  constructor(opts: { churnDefinition: ChurnDefinition; modelVersion?: string; now?: () => Date }) {
    this.churnDefinition = opts.churnDefinition;
    this.modelVersion = opts.modelVersion ?? "verakis-risk-v1";
    this.now = opts.now ?? (() => new Date());
  }

  calculate(input: RiskEngineInput): RiskScoreComputation {
    const latest = latestSignalPerType(input.signals);
    // Only signals known to the catalog can be scored explainably.
    const scored = latest
      .map((signal) => ({ signal, def: getSignalType(signal.type) }))
      .filter((s): s is { signal: Signal; def: SignalTypeDefinition } => s.def !== undefined);

    if (scored.length === 0) {
      throw Errors.validation("Cannot calculate risk: no recognized signals for account", {
        accountId: input.account.id,
        signalCount: input.signals.length,
      });
    }

    // Split each category's weight equally among its PRESENT signals, then
    // renormalize over the total present weight so missing categories do not
    // deflate the score.
    const countByCategory = new Map<string, number>();
    for (const { def } of scored) {
      const cat = effectiveCategory(def.category);
      countByCategory.set(cat, (countByCategory.get(cat) ?? 0) + 1);
    }

    const raw = scored.map(({ signal, def }) => {
      const cat = effectiveCategory(def.category);
      const weight = CATEGORY_WEIGHTS[cat] / (countByCategory.get(cat) as number);
      return { signal, def, weight, risk: normalizeRisk(signal.value, def) };
    });

    const totalWeight = raw.reduce((sum, r) => sum + r.weight, 0);
    const score = Math.round((100 * raw.reduce((sum, r) => sum + r.weight * r.risk, 0)) / totalWeight);

    const contributions: SignalContribution[] = raw
      .map((r) => ({
        signalType: r.def.key,
        label: r.def.label,
        rawValue: r.signal.value,
        previousValue: input.previousValues?.[r.def.key] ?? null,
        normalizedRisk: round2(r.risk),
        weight: round4(r.weight / totalWeight),
        // Contribution expressed in score points so contributions sum to the score.
        weightedContribution: round2((100 * r.weight * r.risk) / totalWeight),
      }))
      .sort((a, b) => b.weightedContribution - a.weightedContribution);

    const { confidence, confidenceBand } = this.computeConfidence(raw);

    return {
      score,
      category: classifyRisk(score),
      primaryRiskFactor: contributions[0].label,
      contributions,
      confidence,
      confidenceBand,
      churnDefinitionId: this.churnDefinition.id,
      modelVersion: this.modelVersion,
    };
  }

  private computeConfidence(raw: { signal: Signal; def: SignalTypeDefinition; risk: number }[]): {
    confidence: number;
    confidenceBand: "low" | "medium" | "high";
  } {
    // Coverage: how much of the scoreable catalog (product/support/relationship)
    // this account actually reports.
    const catalogSize = listSignalTypes().filter((d) =>
      ["product", "support", "relationship"].includes(d.category),
    ).length;
    const coverage = Math.min(1, raw.length / Math.max(1, catalogSize));

    // Recency: fresh signals count fully; stale ones decay toward zero.
    const nowMs = this.now().getTime();
    const recency =
      raw.reduce((sum, r) => {
        const ageDays = Math.max(0, (nowMs - new Date(r.signal.observedAt).getTime()) / 86_400_000);
        if (ageDays <= RECENCY_FULL_DAYS) return sum + 1;
        return sum + Math.max(0, 1 - (ageDays - RECENCY_FULL_DAYS) / (RECENCY_ZERO_DAYS - RECENCY_FULL_DAYS));
      }, 0) / raw.length;

    // Agreement: when normalized risks disagree strongly the prediction is less
    // certain. Variance of values in [0,1] is at most 0.25.
    const mean = raw.reduce((sum, r) => sum + r.risk, 0) / raw.length;
    const variance = raw.reduce((sum, r) => sum + (r.risk - mean) ** 2, 0) / raw.length;
    const agreement = 1 - Math.min(1, variance / 0.25);

    const confidence = Math.round(100 * (0.5 * coverage + 0.3 * recency + 0.2 * agreement));
    const confidenceBand = confidence < 60 ? "low" : confidence < 85 ? "medium" : "high";
    return { confidence, confidenceBand };
  }
}

/** Normalize a raw signal value into a 0..1 risk factor using catalog metadata. */
export function normalizeRisk(value: number, def: SignalTypeDefinition): number {
  if (def.unit === "boolean") {
    return value >= 1 ? 1 : 0;
  }
  const span = def.healthyMax - def.healthyMin;
  const position = span === 0 ? 0 : clamp01((value - def.healthyMin) / span);
  return def.direction === "decreases_risk" ? 1 - position : position;
}

/** Keep only the most recently observed signal per type. */
export function latestSignalPerType(signals: Signal[]): Signal[] {
  const byType = new Map<string, Signal>();
  for (const signal of signals) {
    const existing = byType.get(signal.type);
    if (!existing || new Date(signal.observedAt) > new Date(existing.observedAt)) {
      byType.set(signal.type, signal);
    }
  }
  return [...byType.values()];
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
