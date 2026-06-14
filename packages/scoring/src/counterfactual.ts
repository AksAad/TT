/**
 * Counterfactual ("what if") analysis.
 *
 * Picks the highest-impact actionable signal and simulates moving it to a
 * healthier value through the same risk engine, so the projection is exactly
 * as explainable as the original score.
 */

import { Account, Errors, Signal, SignalTypeDefinition, getSignalType } from "@verakis/core";
import { RiskEngine, RiskEngineInput } from "./risk-engine";

export interface CounterfactualComputation {
  signalType: string;
  currentValue: number;
  targetValue: number;
  currentState: string;
  targetState: string;
  projectedScore: number;
  expectedImpact: string;
}

/**
 * Signals a CSM cannot directly act on. The renewal clock cannot be moved by
 * an intervention, so it is excluded from counterfactual targets.
 */
function isActionable(signalType: string, rawValue: number): boolean {
  if (signalType === "renewal_days") return false;
  // A champion change that has NOT happened (value 0) offers nothing to fix;
  // if it HAS happened (value 1), re-establishing a champion is actionable.
  if (signalType === "champion_change" && rawValue < 1) return false;
  return true;
}

export function computeCounterfactual(
  engine: RiskEngine,
  input: { account: Account; signals: Signal[]; previousValues?: Record<string, number> },
): CounterfactualComputation {
  const baseline = engine.calculate(input);

  // Contributions are already sorted descending by impact.
  const top = baseline.contributions.find((c) => isActionable(c.signalType, c.rawValue));
  if (!top) {
    throw Errors.validation("No actionable signal available for counterfactual analysis", {
      accountId: input.account.id,
    });
  }

  const def = getSignalType(top.signalType);
  if (!def) {
    throw Errors.validation(`Signal type not in catalog: ${top.signalType}`, { signalType: top.signalType });
  }

  const currentValue = top.rawValue;
  const targetValue = healthyTarget(currentValue, def);

  // Re-run the engine with the substituted value; everything else unchanged.
  const simulatedSignals = input.signals.map((s) =>
    s.type === top.signalType ? { ...s, value: targetValue } : s,
  );
  const simulatedInput: RiskEngineInput = { ...input, signals: simulatedSignals };
  const projected = engine.calculate(simulatedInput);

  const currentState = `${def.label} at ${formatValue(currentValue, def)}`;
  const targetState = `${def.label} at ${formatValue(targetValue, def)}`;
  const valueVerb = targetValue > currentValue ? "increases" : "decreases";
  const scoreVerb = projected.score < baseline.score ? "decreases" : projected.score > baseline.score ? "increases" : "stays";
  const expectedImpact =
    `If ${def.label} ${valueVerb} from ${formatValue(currentValue, def)} to ${formatValue(targetValue, def)}, ` +
    `projected churn risk ${scoreVerb} from ${baseline.score} to ${projected.score}.`;

  return {
    signalType: top.signalType,
    currentValue,
    targetValue,
    currentState,
    targetState,
    projectedScore: projected.score,
    expectedImpact,
  };
}

/**
 * Healthy target value: move halfway from the current value toward the healthy
 * end of the range. Half-steps keep targets realistic rather than utopian.
 */
export function healthyTarget(currentValue: number, def: SignalTypeDefinition): number {
  if (def.unit === "boolean") {
    // Healthy end of a boolean signal is whichever value carries zero risk.
    return def.direction === "increases_risk" ? 0 : 1;
  }
  const healthyEnd = def.direction === "decreases_risk" ? def.healthyMax : def.healthyMin;
  return roundToUnit((currentValue + healthyEnd) / 2, def);
}

function roundToUnit(value: number, def: SignalTypeDefinition): number {
  // Ratios keep two decimals; everything else reads naturally as integers.
  return def.unit === "ratio" ? Math.round(value * 100) / 100 : Math.round(value);
}

export function formatValue(value: number, def: SignalTypeDefinition): string {
  switch (def.unit) {
    case "percent":
      return `${value}%`;
    case "days":
      return `${value} days`;
    case "hours":
      return `${value} hours`;
    case "boolean":
      return value >= 1 ? "yes" : "no";
    default:
      return `${value}`;
  }
}
