/**
 * Churn definitions and their evaluation rules.
 * The risk model is always relative to an explicit, auditable churn definition.
 */

import { ChurnDefinition, Errors } from "@verakis/core";

export const DEFAULT_CHURN_DEFINITIONS: ChurnDefinition[] = [
  {
    id: "cd-renewal",
    name: "Renewal Not Executed",
    description: "The account reached its renewal date without executing the renewal contract.",
    rule: "renewal_not_executed",
    active: true,
  },
  {
    id: "cd-cancel",
    name: "Subscription Canceled",
    description: "The account explicitly canceled its subscription.",
    rule: "subscription_canceled",
    active: false,
  },
  {
    id: "cd-mrr50",
    name: "MRR Reduction Over 50%",
    description: "Monthly recurring revenue contracted by 50% or more (partial churn).",
    rule: "mrr_reduction_50",
    active: false,
  },
  {
    id: "cd-inactive90",
    name: "Inactive 90 Days",
    description: "No user from the account has logged in for 90 or more days.",
    rule: "inactive_90d",
    active: false,
  },
];

export interface ChurnFacts {
  renewalExecuted?: boolean;
  subscriptionCanceled?: boolean;
  mrrChangePct?: number;
  daysSinceLastLogin?: number;
}

/**
 * Returns true when the supplied facts satisfy the definition's churn rule.
 * Missing facts never count as churn — absence of evidence is not churn evidence.
 */
export function evaluateChurnDefinition(def: ChurnDefinition, facts: ChurnFacts): boolean {
  switch (def.rule) {
    case "renewal_not_executed":
      return facts.renewalExecuted === false;
    case "subscription_canceled":
      return facts.subscriptionCanceled === true;
    case "mrr_reduction_50":
      return facts.mrrChangePct !== undefined && facts.mrrChangePct <= -50;
    case "inactive_90d":
      return facts.daysSinceLastLogin !== undefined && facts.daysSinceLastLogin >= 90;
    default:
      throw Errors.validation(`Unknown churn definition rule: ${def.rule}`, { definitionId: def.id, rule: def.rule });
  }
}
