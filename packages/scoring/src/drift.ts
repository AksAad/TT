/**
 * Model drift detection.
 *
 * Compares two scoring periods: score distribution shift (Population
 * Stability Index over 10 score buckets), per-signal feature importance
 * deltas, and per-cohort mean score deltas.
 */

import { getSignalType } from "@verakis/core";

export interface DriftComputation {
  featureImportanceShift: Record<string, number>;
  scoreDistributionShift: number;
  cohortDrift: Record<string, number>;
  predictionBehaviorChange: string;
  severity: "none" | "low" | "moderate" | "high";
  summary: string;
}

export interface DriftInput {
  currentScores: number[];
  previousScores: number[];
  currentImportance: Record<string, number>;
  previousImportance: Record<string, number>;
  cohorts?: Record<string, { current: number[]; previous: number[] }>;
}

const SEVERITY_ORDER: DriftComputation["severity"][] = ["none", "low", "moderate", "high"];
/** Smoothing so empty buckets never produce infinite PSI terms. */
const PSI_EPSILON = 1e-4;

export function detectDrift(input: DriftInput): DriftComputation {
  const psi = populationStabilityIndex(input.currentScores, input.previousScores);

  const featureImportanceShift: Record<string, number> = {};
  const featureKeys = new Set([...Object.keys(input.currentImportance), ...Object.keys(input.previousImportance)]);
  for (const key of featureKeys) {
    featureImportanceShift[key] = round4((input.currentImportance[key] ?? 0) - (input.previousImportance[key] ?? 0));
  }

  const cohortDrift: Record<string, number> = {};
  for (const [cohort, scores] of Object.entries(input.cohorts ?? {})) {
    cohortDrift[cohort] = round2(mean(scores.current) - mean(scores.previous));
  }

  // Severity combines distribution shift with the largest importance movement.
  const maxImportanceShift = Math.max(0, ...Object.values(featureImportanceShift).map(Math.abs));
  const psiSeverity: DriftComputation["severity"] =
    psi > 0.25 ? "high" : psi >= 0.1 ? "moderate" : psi >= 0.05 ? "low" : "none";
  const importanceSeverity: DriftComputation["severity"] =
    maxImportanceShift > 0.2 ? "high" : maxImportanceShift >= 0.1 ? "moderate" : maxImportanceShift >= 0.05 ? "low" : "none";
  const severity =
    SEVERITY_ORDER[Math.max(SEVERITY_ORDER.indexOf(psiSeverity), SEVERITY_ORDER.indexOf(importanceSeverity))];

  const meanDelta = round2(mean(input.currentScores) - mean(input.previousScores));
  const predictionBehaviorChange =
    meanDelta === 0
      ? "Mean predicted risk is unchanged between periods."
      : `Mean predicted risk ${meanDelta > 0 ? "rose" : "fell"} by ${Math.abs(meanDelta)} points (from ${round2(mean(input.previousScores))} to ${round2(mean(input.currentScores))}).`;

  const summary = buildSummary(psi, featureImportanceShift, cohortDrift, severity);

  return {
    featureImportanceShift,
    scoreDistributionShift: round4(psi),
    cohortDrift,
    predictionBehaviorChange,
    severity,
    summary,
  };
}

function buildSummary(
  psi: number,
  featureImportanceShift: Record<string, number>,
  cohortDrift: Record<string, number>,
  severity: DriftComputation["severity"],
): string {
  const parts: string[] = [
    `Drift severity is ${severity}: score distribution shift (PSI) is ${round4(psi)}.`,
  ];

  const topFeature = Object.entries(featureImportanceShift).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0];
  if (topFeature && topFeature[1] !== 0) {
    const label = getSignalType(topFeature[0])?.label ?? topFeature[0];
    parts.push(
      `Largest feature importance change: ${label} ${topFeature[1] > 0 ? "gained" : "lost"} ${Math.abs(topFeature[1])} importance.`,
    );
  }

  const topCohort = Object.entries(cohortDrift).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0];
  if (topCohort && topCohort[1] !== 0) {
    parts.push(
      `Largest cohort movement: ${topCohort[0]} mean score ${topCohort[1] > 0 ? "rose" : "fell"} by ${Math.abs(topCohort[1])} points.`,
    );
  }

  return parts.join(" ");
}

/** PSI over 10 equal-width score buckets (0..100). */
export function populationStabilityIndex(current: number[], previous: number[]): number {
  if (current.length === 0 || previous.length === 0) return 0;
  const currentDist = bucketProportions(current);
  const previousDist = bucketProportions(previous);
  let psi = 0;
  for (let i = 0; i < 10; i++) {
    const c = Math.max(currentDist[i], PSI_EPSILON);
    const p = Math.max(previousDist[i], PSI_EPSILON);
    psi += (c - p) * Math.log(c / p);
  }
  return psi;
}

function bucketProportions(scores: number[]): number[] {
  const buckets = new Array<number>(10).fill(0);
  for (const score of scores) {
    const idx = Math.min(9, Math.max(0, Math.floor(score / 10)));
    buckets[idx] += 1;
  }
  return buckets.map((count) => count / scores.length);
}

function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
