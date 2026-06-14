import type { FastifyInstance } from "fastify";
import type { Container } from "../../container";

const CONFIDENCE_BAND = (c: number): string =>
  c >= 0.85 ? "high" : c >= 0.65 ? "medium" : "low";

export function registerBriefingRoutes(app: FastifyInstance, c: Container): void {
  app.get("/api/v1/briefing", async () => {
    const { items: accounts } = await c.repos.accounts.list({ pageSize: 100000 });
    const latest = await c.repos.scores.allLatest();
    const byAccount = new Map(latest.map((s) => [s.accountId, s]));

    // Totals
    let red = 0, amber = 0, green = 0, mrrAtRisk = 0;
    for (const a of accounts) {
      const s = byAccount.get(a.id);
      if (!s) continue;
      if (s.category === "red") { red++; mrrAtRisk += a.mrr; }
      else if (s.category === "amber") { amber++; mrrAtRisk += a.mrr * 0.4; }
      else green++;
    }

    // Ranked: top risky accounts with full briefing context.
    const ranked = accounts
      .map((a) => ({ a, s: byAccount.get(a.id) }))
      .filter((x) => x.s)
      .sort((x, y) => (y.s!.score) - (x.s!.score))
      .slice(0, 10);

    const items = await Promise.all(
      ranked.map(async ({ a, s }) => {
        const score = s!;
        const [narrative, counterfactual, outreach, history] = await Promise.all([
          c.repos.narratives.latest(a.id),
          c.repos.counterfactuals.latest(a.id),
          c.repos.outreach.latest(a.id),
          c.repos.scores.history(a.id, 30),
        ]);
        // 7-day score delta from history
        let scoreDelta7d: number | null = null;
        const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
        const prev = history.find((h) => new Date(h.calculatedAt).getTime() <= weekAgo);
        if (prev) scoreDelta7d = score.score - prev.score;

        return {
          account: {
            id: a.id,
            name: a.name,
            industry: a.industry ?? "",
            planTier: a.planTier ?? "",
            mrr: a.mrr,
            renewalDate: a.renewalDate,
          },
          riskScore: {
            score: score.score,
            category: score.category,
            primaryRiskFactor: score.primaryRiskFactor,
            confidence: score.confidence,
            confidenceBand: CONFIDENCE_BAND(score.confidence),
            calculatedAt: score.calculatedAt,
          },
          scoreDelta7d,
          narrative: narrative ? { text: narrative.text } : null,
          counterfactual: counterfactual
            ? {
                expectedImpact: counterfactual.expectedImpact,
                currentState: counterfactual.currentState,
                targetState: counterfactual.targetState,
                projectedScore: counterfactual.projectedScore,
              }
            : null,
          outreach: outreach
            ? { id: outreach.id, status: outreach.status, subject: outreach.subject }
            : null,
        };
      })
    );

    return {
      generatedAt: new Date().toISOString(),
      totals: { accounts: accounts.length, red, amber, green, mrrAtRisk: Math.round(mrrAtRisk) },
      items,
    };
  });
}
