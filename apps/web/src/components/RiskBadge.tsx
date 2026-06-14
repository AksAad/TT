import type { RiskCategory } from "../api/types";
import { riskCategory } from "../lib/format";

interface RiskBadgeProps {
  score: number;
  category?: RiskCategory;
  large?: boolean;
}

/** Numeric risk score rendered in the canonical risk color. */
export function RiskBadge({ score, category, large }: RiskBadgeProps) {
  const cat = category ?? riskCategory(score);
  return (
    <span
      className={`risk-badge risk-${cat}${large ? " lg" : ""}`}
      role="status"
      aria-label={`Risk score ${Math.round(score)}, ${cat}`}
    >
      {Math.round(score)}
    </span>
  );
}
