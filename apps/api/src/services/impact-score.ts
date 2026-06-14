/**
 * Phase C — Impact Score.
 *
 * Combines three orthogonal factors into a single 0–100 prioritization signal:
 *
 *   impact = riskWeight × mrrWeight × renewalProximityWeight × 100
 *
 *   riskWeight              = riskScore / 100                  (0..1)
 *   mrrWeight               = log1p(mrr) / log1p(MRR_CEILING)  (0..1, saturates)
 *   renewalProximityWeight  = 1 - clamp(daysToRenewal, 0, 180) / 180
 *                                                              (1 = today, 0 = >180d)
 *                             when renewalDate is null we fall back to 0.5 (neutral)
 *
 * Risk alone undervalues large accounts where intervention has more upside,
 * and overvalues small accounts that happen to dip. The log-MRR term keeps a
 * $50k account from being 100× more important than a $500 one. Renewal
 * proximity amplifies near-term churn risk.
 *
 * Returned shape includes the components so the UI can show a "why this
 * ranked here" tooltip (CLAUDE.md: AI outputs must be explainable).
 */

const MRR_CEILING = 100_000;
const RENEWAL_WINDOW_DAYS = 180;

export interface ImpactInput {
  riskScore: number;
  mrr: number;
  renewalDate: string | null;
  now?: Date;
}

export interface ImpactResult {
  score: number;
  components: {
    riskWeight: number;
    mrrWeight: number;
    renewalProximityWeight: number;
    daysToRenewal: number | null;
  };
}

export function computeImpact(input: ImpactInput): ImpactResult {
  const now = input.now ?? new Date();
  const riskWeight = clamp01(input.riskScore / 100);
  const mrrWeight = clamp01(Math.log1p(Math.max(0, input.mrr)) / Math.log1p(MRR_CEILING));

  let daysToRenewal: number | null = null;
  let renewalProximityWeight = 0.5;
  if (input.renewalDate) {
    const r = new Date(input.renewalDate).getTime();
    const days = (r - now.getTime()) / (1000 * 60 * 60 * 24);
    daysToRenewal = Math.round(days);
    if (days <= 0) {
      renewalProximityWeight = 1; // renewal is here / past due — highest priority
    } else {
      renewalProximityWeight = 1 - clamp01(days / RENEWAL_WINDOW_DAYS);
    }
  }
  const score = Math.round(riskWeight * mrrWeight * renewalProximityWeight * 100 * 100) / 100;
  return {
    score,
    components: { riskWeight, mrrWeight, renewalProximityWeight, daysToRenewal },
  };
}

export function sortByImpactDesc<T extends { impact: ImpactResult }>(items: T[]): T[] {
  return [...items].sort((a, b) => b.impact.score - a.impact.score);
}

function clamp01(x: number): number {
  if (!Number.isFinite(x)) return 0;
  if (x < 0) return 0;
  if (x > 1) return 1;
  return x;
}
